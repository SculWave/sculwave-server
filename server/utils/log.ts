export const log = {
    info: (...a: unknown[]) => console.log(new Date().toISOString(), "[bridge]", ...a),
    warn: (...a: unknown[]) => console.warn(new Date().toISOString(), "[bridge] WARN", ...a),
    debug: (...a: unknown[]) => { if (process.env.DEBUG) console.log(new Date().toISOString(), "[bridge] DEBUG", ...a); },
};
export type Logger = typeof log;
