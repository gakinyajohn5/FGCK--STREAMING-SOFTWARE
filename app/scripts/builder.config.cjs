// electron-builder settings. Names come from the same CHURCH_PROFILE the app uses
// (build/profile.cjs is produced by `npm run build`).
const { PRODUCT_NAME: name } = require('../../build/profile.cjs');

module.exports = {
  appId: 'org.fgck.studio', // do not change: Windows uses it to upgrade the existing install
  productName: name,
  copyright: 'NodeFinity Developers',
  directories: { output: 'release' },
  files: ['build/**/*', 'package.json', '!build/test/**', 'node_modules/@stagetimerio/grandiose/dist/**'],
  asarUnpack: ['**/node_modules/@stagetimerio/grandiose/dist/**'],
  // ffmpeg.exe is copied next to the app so the church installs nothing else.
  extraResources: [
    { from: 'node_modules/ffmpeg-static/ffmpeg.exe', to: 'ffmpeg/ffmpeg.exe' },
    // Spoken suggestions: whisper-server.exe and the models are put in app/resources/speech by hand (see its README.txt); without them the app shows "not installed".
    { from: 'app/resources/speech', to: 'speech' },
    // Animated lower thirds tool (MIT), served by the app on this computer only.
    { from: 'app/resources/lower-thirds', to: 'lower-thirds' },
    { from: 'app/resources/tv-graphics', to: 'tv-graphics' },
  ],
  asar: true,
  // Updates are read from a PUBLIC repository that holds only the installers, so the source can stay private.
  publish: [{ provider: 'github', owner: process.env.GITHUB_REPOSITORY_OWNER || 'gakinyajohn5', repo: 'fgck-studio-releases', releaseType: 'release' }],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'app/assets/icon.ico', // product icon: installer, shortcut and taskbar
    signAndEditExecutable: true, // needed to put the icon into the .exe
  },
  nsis: {
    license: 'app/legal/policy.txt', // shown by the installer; declining stops the install
    include: 'app/scripts/installer.nsh', // offers ArtCraft Launcher after a first install
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: 'always',
    createStartMenuShortcut: true,
    shortcutName: name,
    runAfterFinish: true,
    artifactName: `NodeFinity-Church-Studio-Setup-\${version}.\${ext}`,
  },
};
