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

  // Staging/Preview hosts must never compete with the production domain in
  // search. HTML routes get x-robots-tag; assets are left untouched.
  const isPreviewHost =
    url.hostname === 'test.aniraku.tech' ||
    url.hostname.endsWith('.pages.dev');
  if (
    isPreviewHost &&
    !url.pathname.includes('.') &&
    !url.pathname.startsWith('/api/')
  ) {
    const response = await context.next();
    const tagged = new Response(response.body, response);
    tagged.headers.set('x-robots-tag', 'noindex, nofollow');
    return tagged;
  }

  return context.next();
}
