// Expo detects the npm-workspaces monorepo itself (watchFolders + node_modules lookup).
// packages/shared is raw TypeScript and is compiled by Metro like app code.
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
