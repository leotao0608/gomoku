<template>
  <!--
    The start page: pick your color and the opponent, then Play.
    Each choice is a real radio button, only hidden and drawn as a card by its <label>: so the keyboard
    (arrow keys move inside a group), screen readers and form submit all work like a normal form.
    The (i) sits NEXT TO the label, not inside it: a button inside a label would be invalid HTML.
  -->
  <form class="setup" @submit.prevent="emit('start', color, opponent)">
    <fieldset>
      <legend>Your stones</legend>
      <div class="cards">
        <div class="choice">
          <input id="color-black" v-model="color" class="sr-only" type="radio" name="color" value="black" />
          <label for="color-black" class="card">
            <span class="stone black" aria-hidden="true" />
            <span class="title">Black</span>
            <span class="sub">You move first</span>
          </label>
          <InfoTip label="About playing Black">
            <span class="para">
              Black moves first.
            </span>
            <span class="para">Freestyle rules: five or more in a row wins, no forbidden moves.</span>
          </InfoTip>
        </div>
        <div class="choice">
          <input id="color-white" v-model="color" class="sr-only" type="radio" name="color" value="white" />
          <label for="color-white" class="card">
            <span class="stone white" aria-hidden="true" />
            <span class="title">White</span>
            <span class="sub">The AI moves first</span>
          </label>
          <InfoTip label="About playing White">
            White moves after black.
          </InfoTip>
        </div>
      </div>
    </fieldset>

    <fieldset>
      <legend>Opponent</legend>
      <div class="cards three">
        <div class="choice">
          <input id="opp-hard" v-model="opponent" class="sr-only" type="radio" name="opponent" value="hard" />
          <label for="opp-hard" class="card">
            <span class="level" aria-hidden="true">●●●</span>
            <span class="sr-only">Difficulty 3 of 3.</span>
            <span class="title">Hard</span>
            <span class="sub">Stronger network + longer search</span>
          </label>
          <InfoTip label="About the hard AI">
            <span class="para"><b>A stronger neural network + Monte Carlo Tree search</b>:</span>
            <span class="para">
              A bigger network than Medium's (a ResNet, 4 blocks × 64 filters). It learned from the same
              tournament games, then from 10,000 games of AI self-play, trained for around 22 hours.
            </span>
            <span class="para">The search covers up to 800 simulations per move. (Longer thinking time.)</span>
          </InfoTip>
        </div>
        <div class="choice">
          <input id="opp-medium" v-model="opponent" class="sr-only" type="radio" name="opponent" value="medium" />
          <label for="opp-medium" class="card">
            <span class="level" aria-hidden="true"><span class="off">●</span>●●</span>
            <span class="sr-only">Difficulty 2 of 3.</span>
            <span class="title">Medium</span>
            <span class="sub">Neural network + search</span>
          </label>
          <InfoTip label="About the medium AI">
            <span class="para"><b>A neural network + Monte Carlo Tree search</b>:</span>
            <span class="para">
              The network (a ResNet, 4 blocks × 32 filters) learned from ~1 million positions of
               tournament games, trained for around 4 hours. 
            </span>
            <span class="para">The search covers 400 simulations per move. (Medium thinking time.)</span>
          </InfoTip>
        </div>
        <div class="choice">
          <input id="opp-easy" v-model="opponent" class="sr-only" type="radio" name="opponent" value="easy" />
          <label for="opp-easy" class="card">
            <span class="level" aria-hidden="true"><span class="off">●●</span>●</span>
            <span class="sr-only">Difficulty 1 of 3.</span>
            <span class="title">Easy</span>
            <span class="sub">Classic MinMax search</span>
          </label>
          <InfoTip label="About the easy AI">
            <span class="para">
              A MinMax Algorithm with depth 2 search. (Minimal thinking time.)
            </span>
          </InfoTip>
        </div>
      </div>
    </fieldset>

    <button type="submit" class="play" :disabled="busy">{{ busy ? 'Starting…' : 'Play' }}</button>
    <button v-if="showList" type="button" class="play second" :disabled="busy" @click="emit('list')">My games</button>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </form>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { Color, OpponentKind } from '../composables/useGame';

defineProps<{
  busy: boolean;
  error: string | null;
  showList: boolean; // "My games" here? Only for guests: with an account it is in the account menu
}>();
const emit = defineEmits<{ start: [color: Color, opponent: OpponentKind]; list: [] }>();

const color = ref<Color>('black');
const opponent = ref<OpponentKind>('easy');
</script>

<style scoped>
.setup {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  max-width: 520px;
}
fieldset {
  margin: 0;
  padding: 0;
  border: none;
}
legend {
  margin-bottom: 8px;
  padding: 0;
  font-weight: 600;
}
.cards {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.cards.three {
  grid-template-columns: 1fr 1fr 1fr;
}
.choice {
  position: relative; /* the (i) is placed in its top right corner */
}
.choice > .infotip {
  position: absolute;
  top: 8px;
  right: 8px;
}
/* hidden from the eye, but still there for the keyboard and screen readers */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  height: 100%;
  box-sizing: border-box;
  padding: 14px; /* the (i) sits in the top right corner, beside the stone / dots row */
  border: 2px solid #ddd6c8;
  border-radius: 12px;
  background: #fff;
  cursor: pointer;
  transition:
    border-color 0.15s,
    box-shadow 0.15s;
}
.card:hover {
  border-color: #b9b0a0;
}
input:checked + .card {
  border-color: #2b2b2b;
  box-shadow: 0 0 0 1px #2b2b2b;
  background: #fffdf8;
}
input:focus-visible + .card {
  outline: 3px solid #2b6cb0;
  outline-offset: 2px;
}
.title {
  font-size: 1.1rem;
  font-weight: 700;
}
.sub {
  color: #666;
  font-size: 0.9rem;
}
.stone {
  width: 26px;
  height: 26px;
  margin-bottom: 4px;
  border-radius: 50%;
  box-shadow: 0 2px 3px rgb(0 0 0 / 0.3);
}
.stone.black {
  background: radial-gradient(circle at 35% 30%, #666, #111 60%);
}
.stone.white {
  background: radial-gradient(circle at 35% 30%, #fff, #d8d4cc 70%);
  border: 1px solid #bbb;
  box-sizing: border-box;
}
.level {
  margin-bottom: 4px;
  font-size: 1.15rem;
  letter-spacing: 2px;
  line-height: 26px; /* as tall as the stones, so both rows of cards line up */
}
.level .off {
  color: #ccc4b5;
}
.play {
  padding: 12px;
  border: none;
  border-radius: 10px;
  background: #2b2b2b;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 600;
  cursor: pointer;
}
.play:hover:not(:disabled) {
  background: #000;
}
.play.second {
  margin-top: -8px; /* closer to Play than the other parts of the form */
  padding: 10px;
  border: 1px solid #2b2b2b;
  background: transparent;
  color: #2b2b2b;
  font-size: 1rem;
}
.play.second:hover:not(:disabled) {
  background: #fff;
}
.play:focus-visible {
  outline: 3px solid #2b6cb0;
  outline-offset: 2px;
}
.play:disabled {
  opacity: 0.5;
  cursor: default;
}
.error {
  margin: 0;
  color: #b00020;
}
/* a small phone: the same page, a bit smaller, so "Play" is visible without scrolling */
@container main (max-width: 480px) and (max-height: 540px) {
  .setup {
    gap: 12px;
  }
  .cards {
    gap: 8px;
  }
  .card {
    gap: 2px;
    padding: 8px;
  }
  .sub {
    font-size: 0.8rem;
  }
  .stone {
    width: 20px;
    height: 20px;
  }
  .level {
    margin-bottom: 0;
    line-height: 22px;
  }
  .play {
    padding: 9px;
  }
  .play.second {
    margin-top: -4px;
    padding: 7px;
  }
}
/* a phone held sideways: the two questions beside each other, and the two buttons below them */
@container main (min-width: 540px) and (max-height: 440px) {
  .setup {
    display: grid;
    grid-template-columns: 2fr 3fr;
    gap: 12px 20px;
    max-width: 800px;
  }
  fieldset {
    display: flex; /* so the cards of both questions are equally high */
    flex-direction: column;
  }
  .cards {
    flex: 1;
  }
  .card {
    padding: 10px;
  }
  .play.second {
    margin-top: 0;
  }
  .play:last-of-type:not(.second),
  .error {
    grid-column: 1 / -1;
  }
}
</style>
