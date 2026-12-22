// typescript-eslint needs the TypeScript 6 API until it supports 7 (typescript-eslint#10940). Its packages take
// `typescript` from whoever installs them (a peer), which here is 7: this gives them the TypeScript 6 package under
// that name instead. Everything else (tsc, the build, the editor) stays on 7. Remove once typescript-eslint runs on 7.
const TS6 = 'npm:@typescript/typescript6@^6.0.2'
const needsTs6 = (name) => name === 'typescript-eslint' || name === 'ts-api-utils' || name.startsWith('@typescript-eslint/')

module.exports = {
  hooks: {
    readPackage(pkg) {
      if (needsTs6(pkg.name ?? '') && pkg.peerDependencies?.typescript) {
        delete pkg.peerDependencies.typescript
        if (pkg.peerDependenciesMeta) delete pkg.peerDependenciesMeta.typescript
        pkg.dependencies = { ...pkg.dependencies, typescript: TS6 }
      }
      return pkg
    },
  },
}
