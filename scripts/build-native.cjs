const { spawnSync } = require('node:child_process');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

if (process.platform !== 'win32') throw new Error('WormDive requires Windows.');
const root = resolve(__dirname, '..');
const windows = process.env.SystemRoot;
const framework = join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
// What newer parts of Windows look like from here, for reading words in pictures and notifications.
const parts = ['Foundation', 'Graphics', 'Globalization', 'Media', 'Security', 'Storage', 'UI', 'ApplicationModel', 'Data', 'Management', 'System'].map((name) => '/r:' + join(windows, 'System32', 'WinMetadata', `Windows.${name}.winmd`));
mkdirSync(join(root, 'build'), { recursive: true });
// What Windows shows under Properties, Details.
const { version } = require('../package.json');
const about = join(root, 'build', 'About.cs');
writeFileSync(about, `using System.Reflection;
[assembly: AssemblyTitle("WormDive desktop helper")]
[assembly: AssemblyProduct("WormDive")]
[assembly: AssemblyCompany("WormDive")]
[assembly: AssemblyVersion("${version}")]
`);
const result = spawnSync(join(framework, 'csc.exe'), [
  '/nologo', '/optimize+', '/target:exe', '/platform:anycpu',
  '/lib:' + join(framework, 'WPF'), '/r:UIAutomationClient.dll', '/r:UIAutomationTypes.dll', '/r:WindowsBase.dll',
  '/r:Microsoft.CSharp.dll', '/r:System.Core.dll', '/r:System.Data.dll', '/r:System.Drawing.dll', '/r:System.Management.dll', '/r:System.Windows.Forms.dll', '/r:System.Web.Extensions.dll',
  '/r:System.Runtime.dll', '/r:System.Runtime.InteropServices.WindowsRuntime.dll', '/r:System.Runtime.WindowsRuntime.dll', ...parts,
  `/out:${join(root, 'build', 'WormDiveNative.exe')}`, join(root, 'native', 'FramePace.cs'),
  join(root, 'native', 'Desktop.cs'), join(root, 'native', 'Follow.cs'), join(root, 'native', 'Places.cs'), join(root, 'native', 'Talking.cs'), join(root, 'native', 'Machine.cs'), join(root, 'native', 'Health.cs'), join(root, 'native', 'Space.cs'), join(root, 'native', 'Mixer.cs'), join(root, 'native', 'Power.cs'), join(root, 'native', 'Displays.cs'), join(root, 'native', 'Net.cs'), join(root, 'native', 'Installed.cs'), join(root, 'native', 'Play.cs'), join(root, 'native', 'PlayMouse.cs'), join(root, 'native', 'Screen.cs'), join(root, 'native', 'Objects.cs'), join(root, 'native', 'BrowserHost.cs'), join(root, 'native', 'Watch.cs'), join(root, 'native', 'Shown.cs'), join(root, 'native', 'Eyes.cs'), join(root, 'native', 'Single.cs'), join(root, 'native', 'Icons.cs'), join(root, 'native', 'Awake.cs'), join(root, 'native', 'Game.cs'), join(root, 'native', 'Pilot.cs'), join(root, 'native', 'Referee.cs'), join(root, 'native', 'Tactics.cs'), join(root, 'native', 'Runner.cs'), join(root, 'native', 'Actions.cs'), join(root, 'native', 'Kit.cs'), join(root, 'native', 'Bout.cs'), join(root, 'native', 'Fingers.cs'), join(root, 'native', 'Bars.cs'), join(root, 'native', 'Finds.cs'), join(root, 'native', 'Ground.cs'), join(root, 'native', 'Skills.cs'), join(root, 'native', 'Whereabouts.cs'), join(root, 'native', 'Route.cs'), join(root, 'native', 'Operate.cs'), join(root, 'native', 'Programs.cs'), join(root, 'native', 'Startup.cs'), join(root, 'native', 'Printers.cs'), about,
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
