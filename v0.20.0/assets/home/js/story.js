// The pinned story: three steps, one line each, beside the mesh and the DNS answer. Scrolling
// moves the step markers past the middle of the screen; the step rules live in story-steps.js.
// With reduced motion there is no pin: the three lines show as a list and nothing fails on its own.
import { FAIL_AT, STORY_FAILS, enterStep, stepAt } from './story-steps.js';

export function mountStory({ root, fleet, pinned, onStep }) {
  const lines = [...root.querySelectorAll('.steps li')];
  const markers = [...root.querySelectorAll('.markers i')];
  let step = -1, held = false, acting = false;
  const storyCluster = () => fleet.state.clusters.find(c => c.id === STORY_FAILS);

  // once the visitor brings the story's cluster back themselves, that failure is no longer the story's
  fleet.subscribe((_s, change) => {
    if (change.type === 'reset' || (!acting && change.type === 'up' && change.id === STORY_FAILS)) held = false;
  });

  function show(next) {
    if (next === step) return;
    step = next;
    root.dataset.step = String(step);
    lines.forEach((li, i) => li.classList.toggle('on', i === step));
    const c = storyCluster();
    const { action, held: nextHeld } = enterStep(step, { held, up: c.up && !c.draining });
    held = nextHeld;
    acting = true;
    if (action === 'fail') fleet.fail(STORY_FAILS);
    if (action === 'restore') fleet.restore(STORY_FAILS);
    acting = false;
    onStep?.(step);
  }

  if (!pinned) { root.classList.add('flat'); lines.forEach(li => li.classList.add('on')); return { show }; }

  const update = () => show(stepAt(markers.map(m => m.getBoundingClientRect().top), innerHeight));
  // Checked once per frame while the page scrolls, not only when a marker crosses the middle line:
  // a jump (Page Down, a scrollbar drag, a reload part-way down) can carry a marker past that line
  // between two frames, and the step would stay behind.
  let queued = false;
  const onScroll = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; update(); });
  };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  update();
  return { show, failAt: FAIL_AT };
}
