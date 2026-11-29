// Apply the saved appearance before the workspace or access screen paints.
(function () {
  var theme = 'light';
  try {
    var stored = localStorage.getItem('panel-review.theme');
    if (stored === 'dark') theme = 'dark';
    if (stored === 'system') localStorage.setItem('panel-review.theme', 'light');
  } catch (error) {
    // Storage can be unavailable in some browsers.
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themePref = theme;
  var themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.setAttribute('content', theme === 'dark' ? '#141716' : '#f7f8f8');
})();
