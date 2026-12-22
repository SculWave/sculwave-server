import { CELL_SIZE, VERTICAL_MULTIPLIER, SUBSCRIPTION_DISTANCE } from '../config/constants'
import { updateSubscriptions } from '../services/livekit/subscriptions'
import { roomParticipants } from '../state/participants'
import { VoiceParticipant, SubscriptionUpdate } from '../types/livekit'
import { Player } from '../types/player'
import { getPlayerSubscriptions, getRoomSubscriptions } from './subscriptionManager'

export function diffSubscriptions(current: Set<string>, desired: Set<string>) {
  const add = new Set<string>()
  const remove = new Set<string>()

  for (const identity of desired) {
    if (!current.has(identity)) {
      add.add(identity)
    }
  }

  for (const identity of current) {
    if (!desired.has(identity)) {
      remove.add(identity)
    }
  }

  return { add, remove }
}

type BuildOptions = {
  /** Ignore the remembered state and (un)subscribe every other participant explicitly. */
  fullReconcile?: boolean
}

export function buildDesiredSubscriptions(
  roomCode: string,
  hearMatrix: Map<string, Set<string>>,
  options: BuildOptions = {},
) {
  const participants = roomParticipants.get(roomCode)

  if (!participants) return []

  const updates: {
    listener: string
    add: VoiceParticipant[]
    remove: VoiceParticipant[]
    desired: Set<string>
  }[] = []

  for (const [listener, hearable] of hearMatrix.entries()) {
    // After a privacy change nothing remembered can be trusted, so every other participant is
    // told explicitly whether to be heard (add) or not (remove).
    const current = options.fullReconcile
      ? new Set<string>(participants.keys())
      : getPlayerSubscriptions(roomCode, listener)

    const diff = options.fullReconcile
      ? { add: new Set(hearable), remove: new Set([...current].filter((id) => !hearable.has(id) && id !== listener)) }
      : diffSubscriptions(current, hearable)

    const add: VoiceParticipant[] = []
    const remove: VoiceParticipant[] = []

    for (const identity of diff.add) {
      const participant = participants.get(identity)

      if (participant) {
        add.push(participant)
      }
    }

    for (const identity of diff.remove) {
      const participant = participants.get(identity)
      if (participant) {
        remove.push(participant)
      }
    }

    // Only remember a person as subscribed once their audio track is actually known. Otherwise
    // the add is silently treated as done and never retried.
    const applied = new Set<string>()
    for (const identity of hearable) {
      if ((participants.get(identity)?.trackSids.length ?? 0) > 0) applied.add(identity)
    }

    updates.push({
      listener,
      add,
      remove,
      desired: applied,
    })
  }

  return updates
}

export function calculateHearablePlayers(players: Player[]): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>()
  const groups = new Map<string, Player[]>()
  const grid = new Map<string, Player[]>()

  // A group is in a private call when any of its members reports it. Everyone in that group is
  // cut off from proximity voice in both directions: they hear only the group, and only the
  // group hears them.
  const privateGroups = new Set<string>()

  for (const player of players) {
    if (player.groupId && player.groupPrivate) privateGroups.add(player.groupId)
  }

  const isPrivate = (player: Player) => !!player.groupId && privateGroups.has(player.groupId)

  for (const player of players) {
    const id = player.gamertag.toLowerCase()

    result.set(id, new Set())

    if (player.groupId) {
      let members = groups.get(player.groupId)
      if (!members) {
        members = []
        groups.set(player.groupId, members)
      }
      members.push(player)
    }

    const cellX = Math.floor((player.x ?? 0) / CELL_SIZE)
    const cellZ = Math.floor((player.z ?? 0) / CELL_SIZE)
    const key = `${player.dimension}:${cellX}:${cellZ}`

    let bucket = grid.get(key)
    if (!bucket) {
      bucket = []
      grid.set(key, bucket)
    }

    bucket.push(player)
  }

  // Party voice (global)
  for (const members of groups.values()) {
    for (const player of members) {
      const hearable = result.get(player.gamertag.toLowerCase())!

      for (const other of members) {
        if (player === other) continue
        hearable.add(other.gamertag.toLowerCase())
      }
    }
  }

  // Proximity voice
  for (const player of players) {
    // In a private call this player hears nobody outside their group.
    if (isPrivate(player)) continue

    const hearable = result.get(player.gamertag.toLowerCase())!

    const px = player.x ?? 0
    const py = player.y ?? 0
    const pz = player.z ?? 0

    const cellX = Math.floor(px / CELL_SIZE)
    const cellZ = Math.floor(pz / CELL_SIZE)

    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const key = `${player.dimension}:${cellX + ox}:${cellZ + oz}`
        const candidates = grid.get(key)

        if (!candidates) continue

        for (const other of candidates) {
          if (player === other) continue

          if (player.groupId && other.groupId && player.groupId === other.groupId) {
            continue
          }

          // Nobody outside a private call hears the people in it.
          if (isPrivate(other)) continue

          const dx = (other.x ?? 0) - px
          const dy = (other.y ?? 0) - py
          const dz = (other.z ?? 0) - pz

          const horizontal = Math.sqrt(dx * dx + dz * dz)
          const distance = horizontal + Math.abs(dy) * VERTICAL_MULTIPLIER

          if (distance <= SUBSCRIPTION_DISTANCE) {
            hearable.add(other.gamertag.toLowerCase())
          }
        }
      }
    }
  }

  return result
}

export async function applySubscriptionUpdate(roomCode: string, update: SubscriptionUpdate) {
  const addTrackSids: string[] = []
  const removeTrackSids: string[] = []

  for (const participant of update.add) {
    addTrackSids.push(...participant.trackSids)
  }

  for (const participant of update.remove) {
    removeTrackSids.push(...participant.trackSids)
  }

  const addSuccess = await updateSubscriptions(roomCode, update.listener, addTrackSids, true)

  const removeSuccess = await updateSubscriptions(roomCode, update.listener, removeTrackSids, false)

  // Only update the local cache if LiveKit succeeded
  if (!addSuccess || !removeSuccess) {
    return
  }

  const room = getRoomSubscriptions(roomCode)

  room.set(update.listener, new Set(update.desired))
}

const lastPrivateGroups = new Map<string, string>()

/**
 * True when the set of private-call groups in the room changed since the last check.
 * The first check for a room only records the state.
 */
export function hasPrivacyChanged(roomCode: string, players: Player[]): boolean {
  const groups = new Set<string>()
  for (const player of players) {
    if (player.groupId && player.groupPrivate) groups.add(player.groupId)
  }

  const signature = [...groups].sort().join('|')
  const previous = lastPrivateGroups.get(roomCode)
  lastPrivateGroups.set(roomCode, signature)

  return previous !== undefined && previous !== signature
}

export function forgetPrivacyState(roomCode: string) {
  lastPrivateGroups.delete(roomCode)
}
