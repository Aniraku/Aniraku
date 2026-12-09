// Apex → www consolidation.
//
// Both aniraku.tech and www.aniraku.tech are attached to the Pages project,
// so the same document was reachable on two hostnames. Canonicals already
// point at www, but a 301 removes the duplicate URL at the source and keeps
// link equity on one host.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  if (url.hostname === 'aniraku.tech') {
    return Response.redirect(
      `https://www.aniraku.tech${url.pathname}${url.search}`,
      301,
    );
  }
  return context.next();
}
