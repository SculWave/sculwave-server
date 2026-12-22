/**
 * Bridge core. Pure logic: it only talks to the two small interfaces below, so it can be
 * tested without Minecraft or a network.
 *
 * It is a protocol tunnel. It does NOT interpret the voice protocol: the addon speaks the
 * normal /backend protocol (activate, backend-register, backend-auth, backend-heartbeat,
 * backend-shutdown) and the bridge forwards it, behind strict allowlists.
 */
import { Logger } from "@/server/utils/log.js";
import {
    AddonMsg, BridgeMsg, PROTOCOL_VERSION, RX_EVENT_ID, TX_MARK, SEP,
    Reassembler, encodeFrames, parseFrame, randomId, toWire,
} from "./codec.js";


export interface RealmLink {
    /** Called for every private chat line the bot receives. */
    onText(cb: (text: string) => void): void;
    /** Called when the bot's connection to the Realm changes. */
    onState(cb: (up: boolean) => void): void;
    /** Runs a slash command as the bot. */
    sendCommand(command: string): void;
}

export interface BackendSocketHandlers {
    onConnect(): void;
    onDisconnect(reason: string): void;
    onError(reason: string): void;
    onEvent(event: string, data: unknown): void;
}

export interface BackendSocketHandle {
    readonly connected: boolean;
    emit(event: string, data: unknown): void;
    close(): void;
}

export interface BackendLink {
    postJson(path: string, body: string): Promise<{ status: number; body: string }>;
    openSocket(handlers: BackendSocketHandlers): BackendSocketHandle;
}

export interface BridgeOptions {
    maxCommandLength: number;
    flushMs: number;
    commandIntervalMs: number;
    realmGraceMs: number;
}

const HTTP_ALLOWED = new Set(["/api/backend/activate"]);
const NAMESPACE = "/backend";
const TO_BACKEND = new Set(["backend-register", "backend-auth", "backend-heartbeat", "backend-shutdown", "voice-verify-response", "voice-verify-ready"]);
const FROM_BACKEND = new Set([
    "backend-register-success", "backend-register-failed",
    "backend-auth-success", "backend-auth-failed", "voice-state", "voice-verify-request",
]);
const MAX_HTTP_BODY = 8192;
const MAX_PLAYERS = 500;
const CMD_PREFIX = `/scriptevent ${RX_EVENT_ID} `;

export class Bridge {
    readonly run = randomId(8);

    private sid: string | undefined;
    private idCounter = 0;
    private readonly reassembler = new Reassembler();
    private socket: BackendSocketHandle | undefined;
    private socketGen = 0;
    private readonly voice = new Map<string, Record<string, unknown>>();
    private flushTimer: ReturnType<typeof setTimeout> | undefined;
    private readonly queue: string[] = [];
    private queueTimer: ReturnType<typeof setTimeout> | undefined;
    private graceTimer: ReturnType<typeof setTimeout> | undefined;
    private realmUp = false;

    constructor(
        private readonly realm: RealmLink,
        private readonly backend: BackendLink,
        private readonly opts: BridgeOptions,
        private readonly log: Logger,
        private readonly now: () => number = Date.now,
    ) {
        realm.onText((t) => this.handleText(t));
        realm.onState((up) => this.handleRealmState(up));
    }

    /** For dashboards: is an addon session active, and is the backend socket up? */
    get sessionActive(): boolean { return this.sid !== undefined; }
    get backendConnected(): boolean { return this.socket?.connected === true; }

    // ---------- Realm side ----------

    private handleRealmState(up: boolean): void {
        this.realmUp = up;
        if (up) {
            if (this.graceTimer) clearTimeout(this.graceTimer);
            this.graceTimer = undefined;
            return;
        }
        // The Minecraft side vanished. Keep the backend socket for a short grace period.
        this.graceTimer = setTimeout(() => {
            this.log.warn("Realm connection lost for too long: closing backend socket.");
            this.closeSocket();
            this.sid = undefined;
        }, this.opts.realmGraceMs);
    }

    handleText(text: string): void {
        const at = text.indexOf(TX_MARK + SEP);
        if (at === -1) return;
        const frame = parseFrame(text.slice(at + TX_MARK.length + 1));
        if (!frame) return;
        if (this.sid !== frame.sid && frame.parts !== 1) return;

        const json = this.reassembler.push(frame, this.now());
        if (json === undefined) return;

        let msg: AddonMsg;
        try {
            msg = JSON.parse(json) as AddonMsg;
        } catch {
            return;
        }
        if (!msg || typeof msg.t !== "string") return;

        // hello/ping may (re)start a session: this also lets a restarted bridge recover quickly.
        if ((msg.t === "hello" || msg.t === "ping") && this.sid !== frame.sid) {
            this.log.info("Addon session started.");
            this.closeSocket();
            this.sid = frame.sid;
        }
        if (msg.t === "hello") {
            this.send({ t: "ready", v: PROTOCOL_VERSION, run: this.run });
            return;
        }
        if (this.sid !== frame.sid) return; // unknown session: ignore until it says hello

        void this.handleMsg(msg);
    }

    private async handleMsg(msg: AddonMsg): Promise<void> {
        switch (msg.t) {
            case "ping":
                this.send({ t: "pong", run: this.run, sock: this.socket?.connected === true });
                return;

            case "http": {
                const reply = (status: number, body: string) =>
                    this.send({ t: "http-res", id: msg.id, status, body });
                if (!HTTP_ALLOWED.has(msg.path)) return reply(403, "path not allowed");
                if (typeof msg.body !== "string" || msg.body.length > MAX_HTTP_BODY) return reply(413, "body too large");
                try {
                    JSON.parse(msg.body);
                } catch {
                    return reply(400, "invalid json");
                }
                try {
                    const res = await this.backend.postJson(msg.path, msg.body);
                    reply(res.status, res.body);
                } catch (error) {
                    this.log.warn("activate request failed:", String(error));
                    reply(502, JSON.stringify({ success: false, message: "bridge could not reach the server" }));
                }
                return;
            }

            case "open":
                if (msg.ns !== NAMESPACE) return;
                this.openSocket();
                return;

            case "emit":
                if (!TO_BACKEND.has(msg.ev) || !this.socket?.connected) return;
                if (msg.ev === "backend-heartbeat") {
                    const d = msg.d as { players?: unknown } | undefined;
                    if (!d || !Array.isArray(d.players) || d.players.length > MAX_PLAYERS) return;
                }
                this.socket.emit(msg.ev, msg.d);
                return;

            case "close":
                this.closeSocket();
                return;
        }
    }

    // ---------- Backend side ----------

    private openSocket(): void {
        this.closeSocket();
        const gen = ++this.socketGen;
        const live = () => gen === this.socketGen;
        this.socket = this.backend.openSocket({
            onConnect: () => live() && this.send({ t: "sio", s: "connect" }),
            onDisconnect: (r) => {
                if (!live()) return;
                this.socket = undefined;
                this.voice.clear();
                this.send({ t: "sio", s: "disconnect", r });
            },
            onError: (r) => {
                if (!live()) return;
                this.socket = undefined;
                this.send({ t: "sio", s: "error", r });
            },
            onEvent: (ev, d) => live() && this.handleBackendEvent(ev, d),
        });
    }

    private closeSocket(): void {
        this.socketGen++;
        const s = this.socket;
        this.socket = undefined;
        this.voice.clear();
        try {
            s?.close();
        } catch {
            // already closed
        }
    }

    private handleBackendEvent(ev: string, d: unknown): void {
        if (!FROM_BACKEND.has(ev)) return;
        if (ev === "voice-state") {
            const s = d as Record<string, unknown> | undefined;
            if (!s || typeof s.gamertag !== "string") return;
            const compact: Record<string, unknown> = {
                gamertag: s.gamertag,
                connected: s.connected === true,
                muted: s.muted === true,
                speaking: s.speaking === true,
            };
            if (s.bridged === true) compact.bridged = true;
            this.voice.set(s.gamertag.toLowerCase(), compact);
            if (!this.flushTimer) {
                this.flushTimer = setTimeout(() => this.flushVoice(), this.opts.flushMs);
            }
            return;
        }
        this.send({ t: "ev", ev, d });
    }

    private flushVoice(): void {
        this.flushTimer = undefined;
        if (this.voice.size === 0) return;
        const l = [...this.voice.values()].map((v) => ["voice-state", v] as [string, unknown]);
        this.voice.clear();
        this.send({ t: "evs", l });
    }

    // ---------- bridge -> addon ----------

    private send(msg: BridgeMsg): void {
        if (!this.sid) return;
        const maxLen = this.opts.maxCommandLength - CMD_PREFIX.length;
        const frames = encodeFrames(this.sid, (++this.idCounter).toString(36), toWire(msg), maxLen);
        for (const f of frames) this.queue.push(CMD_PREFIX + f);
        this.pump();
    }

    private pump(): void {
        if (this.queueTimer) return;
        const next = this.queue.shift();
        if (next === undefined) return;
        if (this.realmUp) {
            try {
                this.realm.sendCommand(next);
            } catch (error) {
                this.log.warn("sendCommand failed:", String(error));
            }
        }
        this.queueTimer = setTimeout(() => {
            this.queueTimer = undefined;
            this.pump();
        }, this.opts.commandIntervalMs);
    }

    /** Stops timers and closes the backend socket. */
    shutdown(): void {
        this.closeSocket();
        for (const t of [this.flushTimer, this.queueTimer, this.graceTimer]) if (t) clearTimeout(t);
    }
}
