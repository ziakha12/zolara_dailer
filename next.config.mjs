export default {
  serverExternalPackages: ["mongodb"],
  // the service worker must never be cached, or updates would not reach agents
  headers: async () => [{ source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] }],
};
