const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const outDir = path.join(rootDir, 'dist');
const frontendDistDir = path.join(rootDir, 'frontend', 'dist');
const esbuild = require(path.join(rootDir, 'frontend', 'node_modules', 'esbuild'));

function collectAssets(dir, prefix = 'dist') {
  const assets = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    const key = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      Object.assign(assets, collectAssets(fullPath, key));
    } else {
      assets[key] = fullPath;
    }
  }
  return assets;
}

function main() {
  if (!fs.existsSync(frontendDistDir)) {
    console.log('[build-exe] Building frontend...');
    execFileSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['run', 'build'],
      { cwd: path.join(rootDir, 'frontend'), stdio: 'inherit', shell: process.platform === 'win32' }
    );
  }

  fs.mkdirSync(buildDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });

  const bundlePath = path.join(buildDir, 'server.bundle.cjs');
  console.log('[build-exe] Bundling backend with esbuild...');
  esbuild.buildSync({
    entryPoints: [path.join(rootDir, 'backend', 'server.js')],
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    outfile: bundlePath,
    minify: true,
  });

  const seaBlobPath = path.join(buildDir, 'sea-prep.blob');
  const seaConfigPath = path.join(buildDir, 'sea-config.json');
  const assets = collectAssets(frontendDistDir);

  fs.writeFileSync(seaConfigPath, JSON.stringify({
    main: bundlePath,
    output: seaBlobPath,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets,
  }, null, 2));

  console.log('[build-exe] Generating Node SEA blob...');
  execFileSync(process.execPath, [`--experimental-sea-config=${seaConfigPath}`], {
    cwd: rootDir,
    stdio: 'inherit',
  });

  const exeName = process.platform === 'win32' ? 'ADB-Pulse.exe' : 'ADB-Pulse';
  const exePath = path.join(outDir, exeName);
  fs.copyFileSync(process.execPath, exePath);

  console.log('[build-exe] Injecting SEA blob with postject...');
  execFileSync(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    [
      '--yes',
      'postject',
      exeName,
      'NODE_SEA_BLOB',
      path.join('..', 'build', 'sea-prep.blob'),
      '--sentinel-fuse',
      'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    ],
    {
      cwd: outDir,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    }
  );

  console.log(`[build-exe] Done! Executable created at: ${exePath}`);
}

main();
