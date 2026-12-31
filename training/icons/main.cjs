const {app,BrowserWindow,ipcMain}=require('electron');const path=require('path');
app.setPath('userData',path.join(__dirname,'profile'));app.commandLine.appendSwitch('enable-unsafe-webgpu');
app.whenReady().then(()=>{const w=new BrowserWindow({show:false,webPreferences:{nodeIntegration:true,contextIsolation:false,backgroundThrottling:false}});
 w.webContents.on('console-message',(e)=>process.stdout.write((e.message??'')+'\n'));w.webContents.on('render-process-gone',()=>app.exit(2));
 ipcMain.on('done',()=>app.exit(0));w.loadFile(process.argv[2]);});
