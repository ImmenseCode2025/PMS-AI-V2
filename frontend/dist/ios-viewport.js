// iOS Safari zooms the page when a form field under 16px is tapped.
// maximum-scale=1 stops that auto-zoom on iOS, where pinch-zoom still
// works (iOS ignores it for pinch). Not applied on Android, where it
// would block pinch-zoom and there is no focus zoom to prevent.
// Kept as an external file (not an inline <script>) so the production
// Content-Security-Policy can use script-src without 'unsafe-inline'.
(function () {
  var ua = navigator.userAgent;
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (isIOS) {
    document.querySelector('meta[name="viewport"]').setAttribute(
      "content", "width=device-width, initial-scale=1.0, maximum-scale=1, viewport-fit=cover"
    );
  }
})();
