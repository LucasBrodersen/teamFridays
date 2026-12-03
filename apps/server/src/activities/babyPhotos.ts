import { randomBytes } from 'node:crypto'
import type { ActivityAction, ActivityConfig, BabyPhotosView } from '@team-fridays/shared'
import {
  ActivityError,
  requireActive,
  requireHost,
  shuffle,
  type ActivityCtx,
  type ActivityDefinition,
  type Actor,
} from './types'

export interface StoredPhoto {
  /** Unguessable id used in the photo URL; never derived from the owner. */
  token: string
  mime: string
  bytes: Buffer
}

export interface BabyPhotosState {
  phase: 'collecting' | 'guessing' | 'revealed' | 'results'
  /** ownerId -> their childhood photo, decoded once on upload. */
  photos: Map<string, StoredPhoto>
  order: string[]
  currentIndex: number
  /** Suspect choices for the current round: every active participant, shuffled. */
  options: string[]
  /** voterId -> suspected ownerId, for the current round only. */
  votes: Map<string, string>
  scores: Map<string, number>
}

function currentOwnerId(state: BabyPhotosState): string {
  const id = state.order[state.currentIndex]
  if (!id) throw new ActivityError('No current photo')
  return id
}

function rollOptions(state: BabyPhotosState, ctx: ActivityCtx): void {
  state.options = state.order[state.currentIndex] ? shuffle([...ctx.activeIds]) : []
}

function decodeDataUrl(dataUrl: string): StoredPhoto {
  const match = /^data:(image\/[a-z]+);base64,(.+)$/.exec(dataUrl)
  if (!match) throw new ActivityError('Not a valid image')
  return {
    token: randomBytes(16).toString('hex'),
    mime: match[1] as string,
    bytes: Buffer.from(match[2] as string, 'base64'),
  }
}

/**
 * Photos are served over HTTP (cacheable, fetched once per round) instead of
 * being embedded in every snapshot: a 15-person room would otherwise push
 * hundreds of kilobytes to every client on every single vote.
 */
export function photoUrl(ctx: ActivityCtx, photo: StoredPhoto): string {
  return `/api/rooms/${ctx.roomCode}/photos/${photo.token}`
}

export function findPhoto(state: BabyPhotosState, token: string): StoredPhoto | undefined {
  for (const photo of state.photos.values()) if (photo.token === token) return photo
  return undefined
}

export const babyPhotos: ActivityDefinition<BabyPhotosState, BabyPhotosView> = {
  type: 'baby-photos',

  create(config: ActivityConfig): BabyPhotosState {
    if (config.type !== 'baby-photos') throw new ActivityError('Invalid config')
    return {
      phase: 'collecting',
      photos: new Map(),
      order: [],
      currentIndex: 0,
      options: [],
      votes: new Map(),
      scores: new Map(),
    }
  },

  action(state, action: ActivityAction, actor: Actor, ctx: ActivityCtx): void {
    switch (action.kind) {
      case 'baby-photos/submit':
        requireActive(actor, ctx)
        if (state.phase !== 'collecting')
          throw new ActivityError('Photos are closed — the game has started')
        state.photos.set(actor.id, decodeDataUrl(action.photo))
        return
      case 'baby-photos/start':
        requireHost(actor)
        if (state.phase !== 'collecting') throw new ActivityError('Already started')
        if (state.photos.size < 2) throw new ActivityError('Need at least 2 photos to play')
        state.order = shuffle([...state.photos.keys()])
        state.currentIndex = 0
        state.votes.clear()
        state.phase = 'guessing'
        rollOptions(state, ctx)
        return
      case 'baby-photos/vote':
        requireActive(actor, ctx)
        if (state.phase !== 'guessing') throw new ActivityError('Voting is not open')
        if (actor.id === currentOwnerId(state))
          throw new ActivityError("That's you — sit tight and look innocent")
        if (!state.options.includes(action.suspectId))
          throw new ActivityError('Pick one of the listed names')
        state.votes.set(actor.id, action.suspectId)
        return
      case 'baby-photos/reveal': {
        requireHost(actor)
        if (state.phase !== 'guessing') throw new ActivityError('Nothing to reveal')
        if (state.votes.size === 0) throw new ActivityError('No guesses yet')
        const owner = currentOwnerId(state)
        for (const [voterId, suspectId] of state.votes)
          if (suspectId === owner) state.scores.set(voterId, (state.scores.get(voterId) ?? 0) + 1)
        state.phase = 'revealed'
        return
      }
      case 'baby-photos/next':
        requireHost(actor)
        if (state.phase !== 'revealed') throw new ActivityError('Reveal the current photo first')
        state.currentIndex += 1
        state.votes.clear()
        state.phase = state.currentIndex >= state.order.length ? 'results' : 'guessing'
        if (state.phase === 'guessing') rollOptions(state, ctx)
        return
      default:
        throw new ActivityError('Invalid action for this activity')
    }
  },

  view(state, viewerId, ctx): BabyPhotosView {
    const inRound = state.phase === 'guessing' || state.phase === 'revealed'
    const owner = inRound ? currentOwnerId(state) : null
    return {
      type: 'baby-photos',
      phase: state.phase,
      submittedIds: [...state.photos.keys()],
      // Only during collection: the preview of your own upload. Once the game
      // runs, photos are only exposed through the current round / final gallery.
      yourPhoto:
        state.phase === 'collecting' && viewerId && state.photos.has(viewerId)
          ? photoUrl(ctx, state.photos.get(viewerId) as StoredPhoto)
          : null,
      round:
        inRound && owner
          ? {
              number: state.currentIndex + 1,
              total: state.order.length,
              photo: photoUrl(ctx, state.photos.get(owner) as StoredPhoto),
              options: [...state.options],
              youAreOwner: viewerId === owner,
              votedIds: [...state.votes.keys()],
              yourVote: viewerId ? (state.votes.get(viewerId) ?? null) : null,
              reveal:
                state.phase === 'revealed'
                  ? {
                      ownerId: owner,
                      votes: [...state.votes].map(([voterId, suspectId]) => ({
                        voterId,
                        suspectId,
                      })),
                      correctIds: [...state.votes]
                        .filter(([, suspectId]) => suspectId === owner)
                        .map(([voterId]) => voterId),
                    }
                  : null,
            }
          : null,
      scores:
        state.phase === 'results'
          ? ctx.activeIds
              .map((participantId) => ({
                participantId,
                score: state.scores.get(participantId) ?? 0,
              }))
              .sort((a, b) => b.score - a.score)
          : [...state.scores]
              .map(([participantId, score]) => ({ participantId, score }))
              .sort((a, b) => b.score - a.score),
      gallery:
        state.phase === 'results'
          ? state.order.map((participantId) => ({
              participantId,
              photo: photoUrl(ctx, state.photos.get(participantId) as StoredPhoto),
            }))
          : null,
    }
  },
}
