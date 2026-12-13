async function replayBrowserRequest(route) {
  const request = route.request();
  const headers = await request.allHeaders();
  const cookieName = headers['x-benchshop-session'] === 'staff' ? '__Host-benchshop_staff_session' : '__Host-benchshop_session';
  const cookies = await request.frame().page().context().cookies();
  const session = cookies.find(cookie => cookie.name === cookieName && cookie.domain === new URL(request.url()).hostname);
  // The replay runs in a Node HTTP client, outside the browser's Secure-cookie context.
  // Keep the original account and payload when simulating a committed response that was lost.
  if (session) headers.authorization = `Bearer ${session.value}`;
  delete headers.cookie;
  delete headers['x-benchshop-session'];
  return route.fetch({ headers });
}

module.exports = { replayBrowserRequest };
