import './style.css';
import { createHeartExperience } from './scene.js';

const app = document.getElementById('app');
let experience = null;

try {
  experience = createHeartExperience(app);
  experience.start();

  if (import.meta.env.DEV) {
    window.__HEART__ = experience;
  }
} catch (error) {
  console.error('[heart] WebGL initialisation failed', error);
  app.replaceChildren();
  app.classList.add('fallback');
}

if (experience) {
  const wakeAudio = () => {
    experience.enableAudio();
  };

  window.addEventListener('pointerdown', wakeAudio, { passive: true });
  window.addEventListener('touchstart', wakeAudio, { passive: true });
  window.addEventListener('keydown', wakeAudio);

  document.addEventListener('visibilitychange', () => {
    experience.setPageVisible(!document.hidden);
  });

  document.addEventListener(
    'gesturestart',
    (event) => {
      event.preventDefault();
    },
    { passive: false },
  );

  document.addEventListener(
    'touchmove',
    (event) => {
      if (event.cancelable) event.preventDefault();
    },
    { passive: false },
  );

  document.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });
}
