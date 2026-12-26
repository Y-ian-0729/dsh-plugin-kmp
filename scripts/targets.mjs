// Verified against dsh-web-app dependencies and the client packages on npm.
// For 0.1.2-alpha.1 and 0.1.3-alpha.1 use the matching dsh-v* tag's
// packages/bundle/web-app/package.json since neither was published on npm.
export function manifest(pkg, hostVersion) {
  const [major, minor, patch] = hostVersion.split('-')[0].split('.').map(Number)
  const before = version => major === 0 && (minor === 0 || (minor === 1 && patch < version))
  const inject = pkg.dsh.client.inject.filter(id => {
    if (id === '@deepseek-ai/dsh-client-ui-chat') return !before(2)
    if (id === '@deepseek-ai/dsh-client-ui-sidebar-right') return !before(5)
    return true
  })
  return { ...pkg, dsh: { ...pkg.dsh, client: { ...pkg.dsh.client, inject } } }
}
