<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BabyPhotosView } from '@team-fridays/shared'
import { fileToPhotoDataUrl } from '../../lib/image'
import { useRoomStore } from '../../stores/room'
import { useToastsStore } from '../../stores/toasts'
import UiAvatar from '../ui/UiAvatar.vue'
import UiBadge from '../ui/UiBadge.vue'
import UiButton from '../ui/UiButton.vue'
import UiCard from '../ui/UiCard.vue'
import UiProgressBar from '../ui/UiProgressBar.vue'

const props = defineProps<{ view: BabyPhotosView }>()
const room = useRoomStore()
const toasts = useToastsStore()

const fileInput = ref<HTMLInputElement | null>(null)
const uploading = ref(false)

const activeCount = computed(() => room.participants.filter((p) => !p.spectator).length)
const isActive = computed(() => !room.you?.spectator)
const canUpload = computed(() => props.view.phase === 'collecting' && isActive.value)
const canVote = computed(
  () => props.view.phase === 'guessing' && isActive.value && !props.view.round?.youAreOwner,
)
const suspects = computed(() =>
  (props.view.round?.options ?? []).map((id) => ({ id, name: room.nameOf(id) })),
)

async function onFilePicked(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // allow re-picking the same file
  if (!file) return
  uploading.value = true
  try {
    const photo = await fileToPhotoDataUrl(file)
    await room.sendAction({ kind: 'baby-photos/submit', photo })
  } catch (err) {
    toasts.push(err instanceof Error ? err.message : 'Could not upload that photo', 'error')
  } finally {
    uploading.value = false
  }
}
</script>

<template>
  <div class="panel">
    <p class="kicker">Who's That Baby?</p>

    <template v-if="view.phase === 'collecting'">
      <h2 class="title">Upload a photo of yourself as a kid</h2>
      <UiProgressBar :value="view.submittedIds.length" :max="activeCount" label="Photos in" />
      <UiCard v-if="canUpload" class="form">
        <div class="upload">
          <img
            v-if="view.yourPhoto"
            :src="view.yourPhoto"
            alt="Your childhood photo"
            class="preview"
          />
          <div v-else class="placeholder" aria-hidden="true">👶</div>
          <div class="upload-text">
            <p class="strong">
              {{ view.yourPhoto ? 'Looking adorable.' : 'Dig out that old album.' }}
            </p>
            <p class="muted">
              Only you can see it until it's your turn to be guessed. Photos are shrunk in your
              browser before upload and vanish when the room closes.
            </p>
            <input
              ref="fileInput"
              type="file"
              accept="image/*"
              class="sr-only"
              @change="onFilePicked"
            />
            <UiButton
              :variant="view.yourPhoto ? 'secondary' : 'primary'"
              :disabled="uploading"
              @click="fileInput?.click()"
            >
              {{ uploading ? 'Uploading…' : view.yourPhoto ? 'Replace photo' : 'Choose photo' }}
            </UiButton>
          </div>
        </div>
      </UiCard>
      <p v-else-if="room.you?.spectator" class="muted">
        You joined mid-activity — you can play from the next one.
      </p>
      <div v-if="room.isHost" class="host-row">
        <UiButton
          variant="secondary"
          :disabled="view.submittedIds.length < 2"
          @click="room.sendAction({ kind: 'baby-photos/start' })"
        >
          Start ({{ view.submittedIds.length }}/{{ activeCount }} photos)
        </UiButton>
      </div>
    </template>

    <template v-else-if="view.round">
      <div class="round-meta">
        <UiBadge variant="accent">Photo {{ view.round.number }} / {{ view.round.total }}</UiBadge>
      </div>
      <div class="frame">
        <img
          :src="view.round.photo"
          alt="A childhood photo of one of the participants"
          class="photo"
        />
      </div>

      <template v-if="view.phase === 'guessing'">
        <p v-if="view.round.youAreOwner" class="muted">
          That's you! Sit tight and look innocent 😇
        </p>
        <template v-else>
          <p class="muted">Who grew up to be this?</p>
          <div class="suspects">
            <button
              v-for="p in suspects"
              :key="p.id"
              class="suspect"
              :class="{ chosen: view.round.yourVote === p.id }"
              :disabled="!canVote || p.id === room.you?.participantId"
              @click="room.sendAction({ kind: 'baby-photos/vote', suspectId: p.id })"
            >
              <UiAvatar :name="p.name" size="sm" />
              <span>{{ p.name }}</span>
            </button>
          </div>
        </template>
        <UiProgressBar
          :value="view.round.votedIds.length"
          :max="Math.max(activeCount - 1, 0)"
          label="Guesses in"
        />
        <div v-if="room.isHost" class="host-row">
          <UiButton
            variant="secondary"
            :disabled="view.round.votedIds.length === 0"
            @click="room.sendAction({ kind: 'baby-photos/reveal' })"
          >
            Reveal ({{ view.round.votedIds.length }}/{{ Math.max(activeCount - 1, 0) }})
          </UiButton>
        </div>
      </template>

      <template v-else-if="view.round.reveal">
        <UiCard class="stack" aria-live="polite">
          <div class="owner-line">
            <UiAvatar :name="room.nameOf(view.round.reveal.ownerId)" />
            <span class="strong">It's {{ room.nameOf(view.round.reveal.ownerId) }}!</span>
          </div>
          <p class="muted">
            <template v-if="view.round.reveal.correctIds.length">
              Guessed right: {{ view.round.reveal.correctIds.map(room.nameOf).join(', ') }} (+1)
            </template>
            <template v-else>Nobody got it — some glow-up.</template>
          </p>
          <ul class="votes">
            <li v-for="v in view.round.reveal.votes" :key="v.voterId">
              {{ room.nameOf(v.voterId) }} guessed {{ room.nameOf(v.suspectId) }}
            </li>
          </ul>
        </UiCard>
        <div v-if="room.isHost" class="host-row">
          <UiButton @click="room.sendAction({ kind: 'baby-photos/next' })">
            {{ view.round.number < view.round.total ? 'Next photo' : 'Show final scores' }}
          </UiButton>
        </div>
      </template>
    </template>

    <template v-else-if="view.phase === 'results'">
      <h2 class="title">Final scores 🏆</h2>
      <UiCard>
        <ol class="scores" aria-live="polite">
          <li v-for="(s, i) in view.scores" :key="s.participantId" class="score-row">
            <span class="rank">{{ i + 1 }}</span>
            <UiAvatar :name="room.nameOf(s.participantId)" size="sm" />
            <span>{{ room.nameOf(s.participantId) }}</span>
            <UiBadge :variant="s.score > 0 && i === 0 ? 'success' : 'neutral'">
              {{ s.score }} {{ s.score === 1 ? 'point' : 'points' }}
            </UiBadge>
          </li>
        </ol>
      </UiCard>
      <h3 class="subtitle">The album 📸</h3>
      <div v-if="view.gallery" class="gallery">
        <figure v-for="g in view.gallery" :key="g.participantId" class="polaroid">
          <img :src="g.photo" :alt="`${room.nameOf(g.participantId)} as a kid`" />
          <figcaption>{{ room.nameOf(g.participantId) }}</figcaption>
        </figure>
      </div>
    </template>
  </div>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.kicker {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--color-accent);
}
.title {
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-bold);
  line-height: var(--line-height-tight);
}
.subtitle {
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-semibold);
}
.round-meta {
  display: flex;
  gap: var(--space-3);
}
.form,
.stack {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.upload {
  display: flex;
  gap: var(--space-4);
  align-items: center;
  flex-wrap: wrap;
}
.upload-text {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  flex: 1;
  min-width: 200px;
  align-items: flex-start;
}
.preview,
.placeholder {
  width: 120px;
  height: 120px;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  object-fit: cover;
  flex-shrink: 0;
}
.placeholder {
  display: grid;
  place-items: center;
  font-size: var(--font-size-3xl);
  background: var(--color-surface-sunken);
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
.frame {
  display: flex;
  justify-content: center;
  padding: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-lg);
}
.photo {
  max-width: 100%;
  max-height: 60vh;
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
  object-fit: contain;
}
.host-row {
  display: flex;
}
.muted {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}
.suspects {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: var(--space-2);
}
.suspect {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 2px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  cursor: pointer;
  font-size: var(--font-size-sm);
}
.suspect:hover:not(:disabled) {
  border-color: var(--color-border-strong);
}
.suspect:disabled {
  opacity: 0.5;
  cursor: default;
}
.suspect.chosen {
  border-color: var(--color-accent);
  background: var(--color-accent-soft);
}
.owner-line {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}
.strong {
  font-weight: var(--font-weight-semibold);
  font-size: var(--font-size-lg);
}
.votes {
  margin: 0;
  padding-left: var(--space-4);
  font-size: var(--font-size-sm);
  color: var(--color-text-muted);
}
.scores {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.score-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.score-row :last-child {
  margin-left: auto;
}
.rank {
  font-weight: var(--font-weight-bold);
  color: var(--color-text-faint);
  width: 1.5em;
}
.gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
  gap: var(--space-3);
}
.polaroid {
  margin: 0;
  padding: var(--space-2) var(--space-2) var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-sm);
  text-align: center;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
}
.polaroid img {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: var(--radius-sm);
  margin-bottom: var(--space-2);
}
</style>
