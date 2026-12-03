import { describe, expect, it } from 'vitest'
import { babyPhotos, findPhoto, type BabyPhotosState } from '../src/activities/babyPhotos'
import { ActivityError, type Actor } from '../src/activities/types'

const ctx = { roomCode: 'FRI-TEST', activeIds: ['h', 'a', 'b'] }
const host: Actor = { id: 'h', isHost: true, spectator: false }
const ana: Actor = { id: 'a', isHost: false, spectator: false }
const ben: Actor = { id: 'b', isHost: false, spectator: false }

const actorById = (id: string): Actor => [host, ana, ben].find((x) => x.id === id) as Actor
// Distinct, decodable payloads per participant.
const rawOf = (id: string): string => `PHOTO OF ${id}`
const photoOf = (id: string): string =>
  `data:image/jpeg;base64,${Buffer.from(rawOf(id)).toString('base64')}`
const urlRe = /^\/api\/rooms\/FRI-TEST\/photos\/[0-9a-f]{32}$/

function collecting(): BabyPhotosState {
  const state = babyPhotos.create({ type: 'baby-photos' }, ctx)
  for (const actor of [host, ana, ben])
    babyPhotos.action(state, { kind: 'baby-photos/submit', photo: photoOf(actor.id) }, actor, ctx)
  return state
}

function started(): BabyPhotosState {
  const state = collecting()
  babyPhotos.action(state, { kind: 'baby-photos/start' }, host, ctx)
  return state
}

describe('baby photos', () => {
  it('needs 2+ photos, host-only start, and lets people replace their upload', () => {
    const state = babyPhotos.create({ type: 'baby-photos' }, ctx)
    babyPhotos.action(state, { kind: 'baby-photos/submit', photo: photoOf('a') }, ana, ctx)
    babyPhotos.action(
      state,
      {
        kind: 'baby-photos/submit',
        photo: `data:image/png;base64,${Buffer.from('v2').toString('base64')}`,
      },
      ana,
      ctx,
    )
    expect(state.photos.get('a')?.bytes.toString()).toBe('v2')
    expect(state.photos.get('a')?.mime).toBe('image/png')
    expect(state.photos.size).toBe(1)
    expect(() => babyPhotos.action(state, { kind: 'baby-photos/start' }, host, ctx)).toThrow(
      ActivityError,
    )
    babyPhotos.action(state, { kind: 'baby-photos/submit', photo: photoOf('b') }, ben, ctx)
    expect(() => babyPhotos.action(state, { kind: 'baby-photos/start' }, ana, ctx)).toThrow(
      ActivityError,
    )
    babyPhotos.action(state, { kind: 'baby-photos/start' }, host, ctx)
    expect(state.phase).toBe('guessing')
    expect(() =>
      babyPhotos.action(state, { kind: 'baby-photos/submit', photo: photoOf('h') }, host, ctx),
    ).toThrow(ActivityError)
  })

  it('rejects spectators', () => {
    const state = babyPhotos.create({ type: 'baby-photos' }, ctx)
    const late: Actor = { id: 'late', isHost: false, spectator: true }
    expect(() =>
      babyPhotos.action(state, { kind: 'baby-photos/submit', photo: photoOf('late') }, late, ctx),
    ).toThrow(ActivityError)
  })

  it('while collecting, only echoes your own photo back — never anyone else’s', () => {
    const state = collecting()
    const view = babyPhotos.view(state, 'a', ctx)
    expect(view.yourPhoto).toMatch(urlRe)
    expect(view.yourPhoto).toContain(state.photos.get('a')?.token)
    expect(view.submittedIds.sort()).toEqual(['a', 'b', 'h'])
    const serialized = JSON.stringify(view)
    for (const id of ['h', 'b']) expect(serialized).not.toContain(state.photos.get(id)?.token)
    expect(serialized).not.toContain('base64')
    expect(babyPhotos.view(state, null, ctx).yourPhoto).toBeNull()
  })

  it('shows the photo but NEVER its owner before the reveal', () => {
    const state = started()
    const owner = state.order[0]!
    const guesser = ctx.activeIds.find((id) => id !== owner)!
    const view = babyPhotos.view(state, guesser, ctx)
    expect(view.round?.photo).toMatch(urlRe)
    expect(view.round?.photo).toContain(state.photos.get(owner)?.token)
    expect(view.round?.reveal).toBeNull()
    expect(view.gallery).toBeNull()
    expect(view.yourPhoto).toBeNull()
    const serialized = JSON.stringify(view)
    expect(serialized).not.toContain('ownerId')
    // Only the current photo is on the wire, not the other uploads.
    // Only the current photo's token is on the wire, not the other uploads'.
    for (const id of ctx.activeIds)
      if (id !== owner) expect(serialized).not.toContain(state.photos.get(id)?.token)
    expect([...view.round!.options].sort()).toEqual([...ctx.activeIds].sort())
    // The owner themselves knows it is theirs.
    expect(babyPhotos.view(state, owner, ctx).round?.youAreOwner).toBe(true)
  })

  it('blocks the owner from voting, rejects outsiders, and scores correct guessers', () => {
    const state = started()
    const owner = state.order[0]!
    const guessers = ctx.activeIds.filter((id) => id !== owner)
    expect(() =>
      babyPhotos.action(
        state,
        { kind: 'baby-photos/vote', suspectId: guessers[0]! },
        actorById(owner),
        ctx,
      ),
    ).toThrow(ActivityError)
    expect(() =>
      babyPhotos.action(
        state,
        { kind: 'baby-photos/vote', suspectId: 'not-a-player' },
        actorById(guessers[0]!),
        ctx,
      ),
    ).toThrow(ActivityError)
    expect(() => babyPhotos.action(state, { kind: 'baby-photos/reveal' }, host, ctx)).toThrow(
      ActivityError,
    )
    babyPhotos.action(
      state,
      { kind: 'baby-photos/vote', suspectId: owner },
      actorById(guessers[0]!),
      ctx,
    )
    babyPhotos.action(
      state,
      { kind: 'baby-photos/vote', suspectId: guessers[0]! },
      actorById(guessers[1]!),
      ctx,
    )
    babyPhotos.action(state, { kind: 'baby-photos/reveal' }, host, ctx)
    const reveal = babyPhotos.view(state, null, ctx).round!.reveal!
    expect(reveal.ownerId).toBe(owner)
    expect(reveal.correctIds).toEqual([guessers[0]])
    expect(state.scores.get(guessers[0]!)).toBe(1)
    expect(state.scores.get(guessers[1]!)).toBeUndefined()
  })

  it('rotates through all photos and ends with a leaderboard and the full album', () => {
    const state = started()
    for (let i = 0; i < 3; i++) {
      const owner = state.order[i]!
      const guesser = ctx.activeIds.find((id) => id !== owner)!
      babyPhotos.action(
        state,
        { kind: 'baby-photos/vote', suspectId: owner },
        actorById(guesser),
        ctx,
      )
      babyPhotos.action(state, { kind: 'baby-photos/reveal' }, host, ctx)
      babyPhotos.action(state, { kind: 'baby-photos/next' }, host, ctx)
    }
    expect(state.phase).toBe('results')
    const view = babyPhotos.view(state, null, ctx)
    expect(view.scores).toHaveLength(3)
    expect(view.round).toBeNull()
    expect(view.gallery?.map((g) => g.participantId).sort()).toEqual(['a', 'b', 'h'])
    for (const g of view.gallery!) {
      expect(g.photo).toMatch(urlRe)
      expect(g.photo).toContain(state.photos.get(g.participantId)?.token)
    }
  })

  it('serves photos by unguessable token, never by participant id', () => {
    const state = collecting()
    const tokens = [...state.photos.values()].map((p) => p.token)
    expect(new Set(tokens).size).toBe(3)
    for (const [id, photo] of state.photos) {
      expect(photo.token).toHaveLength(32)
      expect(findPhoto(state, photo.token)?.bytes.toString()).toBe(rawOf(id))
    }
    expect(findPhoto(state, 'a')).toBeUndefined()
    expect(findPhoto(state, 'nope')).toBeUndefined()
  })
})
