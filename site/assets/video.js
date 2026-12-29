// 遊び方の動画の区切りと全画面。押すまで動画の本体は読み込まない
const whenReady = (video, run) => (video.readyState ? run() : video.addEventListener('loadedmetadata', run, { once: true }));

addEventListener('click', (e) => {
  const button = e.target.closest?.('[data-seek], [data-full]');
  if (!button) return;
  const video = button.closest('.video-box').querySelector('video');
  video.play()?.catch?.(() => {});
  if (button.dataset.seek !== undefined) return whenReady(video, () => { video.currentTime = Number(button.dataset.seek); });
  if (video.requestFullscreen) video.requestFullscreen().then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  else whenReady(video, () => video.webkitEnterFullscreen?.());
});
