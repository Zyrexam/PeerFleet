export function notFoundView() {
  return {
    title: 'Page not found — PeerFleet',
    announce: 'Page not found',
    html: `
      <div class="page">
        <div class="container">
          <div class="view-head">
            <h1>Page not found.</h1>
            <p>That route is not part of this preview. The home page still has everything.</p>
          </div>
          <a class="btn btn--primary" href="#/">Back to home</a>
        </div>
      </div>
    `,
  }
}
