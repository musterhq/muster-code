// The phone protocol, chart parser and workflow parser are shared with the desktop app (packages/agent-app/src/shared), so Metro
// watches that folder too. Only modules imported by the mobile app are bundled.
const path = require('node:path');
const {getDefaultConfig} = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
config.watchFolders = [path.resolve(__dirname, '../agent-app/src/shared')];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
module.exports = config;
