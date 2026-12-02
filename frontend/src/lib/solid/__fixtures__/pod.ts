export function createPodFixture() {
  const containers = new Set<string>();
  const documents = new Map<string, string>();
  const putErrors = new Map<string, number>();
  const requests: { method: string; url: string }[] = [];
  let authenticated = true;

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    requests.push({ method, url });
    if (!authenticated) return new Response(null, { status: 401 });
    if (method === "PUT") {
      const error = putErrors.get(url);
      if (error) return new Response(null, { status: error });
      if (url.endsWith("/")) {
        if (containers.has(url)) {
          return new Response(null, { status: url.endsWith("/public/") ? 403 : 409 });
        }
        containers.add(url);
      } else {
        documents.set(url, String(init?.body ?? ""));
      }
      return new Response(null, { status: 205 });
    }
    if (method === "DELETE") {
      return new Response(null, { status: documents.delete(url) ? 204 : 404 });
    }
    if (method === "GET" && containers.has(url)) {
      const children = [...documents.keys()]
        .filter((child) => child.startsWith(url) && !child.slice(url.length).includes("/"))
        .map((child) => `<${child.slice(url.length)}>`);
      return new Response(
        `@prefix ldp: <http://www.w3.org/ns/ldp#>.\n${children.length ? `<> ldp:contains ${children.join(", ")} .` : ""}`,
        { headers: { "Content-Type": "text/turtle" } },
      );
    }
    if (method === "GET" && documents.has(url)) {
      return new Response(documents.get(url), {
        headers: { "Content-Type": "application/ld+json" },
      });
    }
    return new Response(null, { status: 404 });
  };

  return {
    fetch, containers, documents, putErrors, requests,
    setAuthenticated: (value: boolean) => { authenticated = value; },
  };
}
