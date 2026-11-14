// The working example in the hero: one button that applies the fix and undoes it.
// No tracking, no requests. If this script does not run, the page still reads fine.
(() => {
  const decline = document.getElementById('demo-no');
  const button = document.getElementById('demo-fix');
  const state = document.getElementById('demo-state');
  const status = document.getElementById('demo-status');
  if (!decline || !button || !state || !status) return;

  const original = decline.textContent;
  const fixLabel = button.textContent;
  let fixed = false;

  button.addEventListener('click', () => {
    fixed = !fixed;
    decline.textContent = fixed ? 'No thanks' : original;
    button.textContent = fixed ? 'Undo' : fixLabel;
    state.hidden = !fixed;
    status.textContent = fixed
      ? 'Fixed. The button on the example page now says: No thanks.'
      : 'Undone. The button on the example page has its first wording again.';
  });
})();
