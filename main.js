// main.js - FINAL CORRECTED VERSION

const { app, BrowserWindow, ipcMain, dialog, Menu, shell, Notification, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const Papa = require('papaparse');
const { autoUpdater } = require('electron-updater');
const log = require('electron-log');
const { v4: uuidv4 } = require('uuid');
const PizZip = require('pizzip');
const Docxtemplater = require('docxtemplater');
const os = require('os');
const iconv = require('iconv-lite');

// --- Auto Updater Configuration ---
autoUpdater.logger = log;
autoUpdater.logger.transports.file.level = 'info';
log.info('App starting...');

// --- Global Variables ---
let mainWindow;
let welcomeWindow;
let currentProfile;

// --- Dynamic Path Configuration ---
const defaultConfigPath = app.getPath('userData');
const appConfigFile = path.join(defaultConfigPath, 'config.json');

function getRootDataPath() {
    if (fs.existsSync(appConfigFile)) {
        try {
            const config = JSON.parse(fs.readFileSync(appConfigFile, 'utf-8'));
            if (config.dataDirectory && fs.existsSync(config.dataDirectory)) {
                return config.dataDirectory;
            }
        } catch (e) {
            log.error('Could not read or parse app config file, falling back to default.', e);
        }
    }
    return defaultConfigPath;
}

// --- Paths Configuration (Now dynamic, initialized after profile selection) ---
let userDataPath;
let dataFilePath;
let settingsFilePath;
let documentsPath;
let backupsPath;

function initializeProfilePaths(profile) {
    currentProfile = profile;
    const rootDataPath = getRootDataPath();
    userDataPath = path.join(rootDataPath, profile); // Profile-specific subdirectory

    if (!fs.existsSync(userDataPath)) {
        fs.mkdirSync(userDataPath, { recursive: true });
    }

    dataFilePath = path.join(userDataPath, 'data.json');
    settingsFilePath = path.join(userDataPath, 'settings.json');
    documentsPath = path.join(userDataPath, 'documents');
    backupsPath = path.join(userDataPath, 'backups');

    if (!fs.existsSync(documentsPath)) fs.mkdirSync(documentsPath, { recursive: true });
    if (!fs.existsSync(backupsPath)) fs.mkdirSync(backupsPath, { recursive: true });
    log.info(`Paths initialized for profile '${profile}' in: ${userDataPath}`);
}
// --- End of New Section ---


// --- Helper Functions ---
const formatDate = (dateStr) => !dateStr ? '—' : new Date(dateStr).toLocaleDateDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });

// --- Automatic Backup Function ---
function handleAutomaticBackup() {
    if (!fs.existsSync(dataFilePath)) return;
    const today = new Date().toISOString().split('T')[0];
    const backupFilePath = path.join(backupsPath, `data-backup-${today}.json`);
    if (fs.existsSync(backupFilePath)) return;
    try {
        fs.copyFileSync(dataFilePath, backupFilePath);
        log.info(`Successfully created daily backup: ${backupFilePath}`);
        const files = fs.readdirSync(backupsPath);
        files.forEach(file => {
            const filePath = path.join(backupsPath, file);
            const stat = fs.statSync(filePath);
            const sevenDaysAgo = new Date().setDate(new Date().getDate() - 7);
            if (stat.mtime < sevenDaysAgo) {
                fs.unlinkSync(filePath);
                log.info(`Deleted old backup: ${file}`);
            }
        });
    } catch (error) {
        log.error('Failed to create or clean up backups:', error);
    }
}

function createWelcomeWindow() {
  welcomeWindow = new BrowserWindow({
    width: 600,
    height: 400,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
    frame: false,
    resizable: false,
    center: true,
  });
  welcomeWindow.loadFile('welcome.html');
}

function createMainWindow() {
  handleAutomaticBackup();

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    }
  });

  mainWindow.loadFile('index.html');
  
  mainWindow.once('ready-to-show', () => {
    autoUpdater.checkForUpdatesAndNotify();
  });

  let isQuitting = false;
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault(); 
      log.info('Window close intercepted. Attempting to save data...');
      mainWindow.webContents.send('app-closing-save-data');
      ipcMain.once('data-saved-before-quit', () => {
        log.info('Data saved. Proceeding to quit.');
        isQuitting = true;
        app.quit();
      });
      setTimeout(() => {
          if (!isQuitting) {
              log.warn('Renderer did not confirm save, forcing quit.');
              isQuitting = true;
              app.quit();
          }
      }, 2000);
    }
  });
}

const menuTemplate = [
  {
    label: 'File',
    submenu: [
      { label: 'Save Data', accelerator: 'CmdOrCtrl+S', click: () => mainWindow.webContents.send('trigger-save') },
      { label: 'Backup Data As...', accelerator: 'CmdOrCtrl+Shift+S', click: () => mainWindow.webContents.send('trigger-backup') },
      { type: 'separator' },
      { role: 'quit' }
    ]
  },
  {
    label: 'View',
    submenu: [ { role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' } ]
  },
  {
    label: 'Help',
    submenu: [
      {
        label: 'About',
        click: () => {
          dialog.showMessageBox(mainWindow, { type: 'info', title: 'About', message: 'Rental Management System v1.4.0', detail: 'Created by Dr. Johnny Marshy.' });
        }
      }
    ]
  }
];

app.whenReady().then(() => {
  const menu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(menu);
  createWelcomeWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWelcomeWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

// --- IPC Handlers ---

// --- Profile Selection ---
ipcMain.on('profile-selected', (event, profile) => {
    initializeProfilePaths(profile);
    if (welcomeWindow) {
        welcomeWindow.close();
        welcomeWindow = null;
    }
    createMainWindow();
});

// --- Data Path Management ---
ipcMain.handle('get-data-path', () => {
    return getRootDataPath();
});

ipcMain.handle('change-data-path', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
        title: 'Select a New Data Folder',
        properties: ['openDirectory']
    });

    if (canceled || filePaths.length === 0) {
        return { success: false, error: 'User canceled selection.' };
    }

    const newPath = filePaths[0];
    const oldPath = getRootDataPath();

    if (newPath === oldPath) {
        return { success: true, message: 'The new path is the same as the current one. No changes made.' };
    }

    try {
        // Copy all profile folders and other data from the old location to the new one.
        const items = fs.readdirSync(oldPath);
        for (const item of items) {
            // Don't copy the config file itself, as it's not part of the profile data
            if (item !== 'config.json') {
                const oldItemPath = path.join(oldPath, item);
                const newItemPath = path.join(newPath, item);
                fs.cpSync(oldItemPath, newItemPath, { recursive: true });
            }
        }

        // Update the app config file to point to the new directory
        fs.writeFileSync(appConfigFile, JSON.stringify({ dataDirectory: newPath }, null, 2));

        // Inform the user and restart
        dialog.showMessageBox(mainWindow, {
            type: 'info',
            title: 'Path Changed Successfully',
            message: 'The data path has been updated. The application will now restart to apply the changes.'
        }).then(() => {
            app.relaunch();
            app.exit();
        });

        return { success: true };

    } catch (e) {
        log.error('Failed to change data path:', e);
        return { success: false, error: e.message };
    }
});
// --- End of Data Path Management ---

ipcMain.handle('get-system-theme', () => {
    return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
});

ipcMain.on('open-external-link', (event, url) => {
    shell.openExternal(url);
});

// Settings
ipcMain.handle('load-settings', () => {
    const commonDefaults = { 
        notifyLeaseExpiry: true, 
        notifyLeaseDays: 30, 
        accentColor: '#0d6efd',
        theme: 'system',
        graphColor: '#22c55e',
        animationsEnabled: true,
        customFields: [],
        fontSizeMultiplier: 1,
    };

    const profileDefaults = currentProfile === 'קפריסין' 
        ? { currencySymbol: '€' } 
        : { currencySymbol: '₪' }; // Israel is the default

    const defaults = { ...commonDefaults, ...profileDefaults };

    try {
        if (fs.existsSync(settingsFilePath)) {
            const savedSettings = JSON.parse(fs.readFileSync(settingsFilePath, 'utf8'));
            return { ...defaults, ...savedSettings };
        }
    } catch (e) { log.error('Could not load settings:', e); }
    return defaults;
});
ipcMain.handle('save-settings', (event, settings) => {
    try {
        fs.writeFileSync(settingsFilePath, JSON.stringify(settings, null, 2));
        return { success: true };
    } catch (e) { return { success: false, error: e.message }; }
});

// Data
ipcMain.handle('load-data', () => {
    try { if (fs.existsSync(dataFilePath)) return JSON.parse(fs.readFileSync(dataFilePath, 'utf8')); } catch (e) { log.error(e); }
    return { properties: [], tenants: [], events: [], expenses: [], payments: [] };
});
ipcMain.handle('save-data', (event, data) => {
    try { fs.writeFileSync(dataFilePath, JSON.stringify(data, null, 2)); return { success: true }; } catch (e) { return { success: false, error: e.message }; }
});

// Backup & Restore
ipcMain.handle('backup-data', async (event, data) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Save Data Backup',
        defaultPath: `rent-manager-backup-${new Date().toISOString().split('T')[0]}.zip`,
        filters: [{ name: 'Backup Files', extensions: ['zip'] }]
    });

    if (canceled || !filePath) {
        return { success: false, error: 'Backup canceled by user.' };
    }

    try {
        const zip = new PizZip();
        zip.file('data.json', JSON.stringify(data, null, 2));

        if (fs.existsSync(documentsPath)) {
            const docFolder = zip.folder('documents');
            const files = fs.readdirSync(documentsPath);
            for (const file of files) {
                const content = fs.readFileSync(path.join(documentsPath, file));
                docFolder.file(file, content);
            }
        }

        const content = zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
        fs.writeFileSync(filePath, content);
        return { success: true, path: filePath };
    } catch (e) {
        log.error('Backup failed:', e);
        return { success: false, error: e.message };
    }
});

ipcMain.handle('restore-data-from-backup', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
        title: 'Restore from Backup',
        filters: [{ name: 'Backup Files', extensions: ['zip'] }],
        properties: ['openFile']
    });

    if (canceled || filePaths.length === 0) {
        return { success: false, error: 'Restore canceled by user.' };
    }

    try {
        const backupContent = fs.readFileSync(filePaths[0]);
        const zip = new PizZip(backupContent);

        const dataFile = zip.file('data.json');
        if (!dataFile) {
            return { success: false, error: 'Invalid backup file: data.json not found.' };
        }

        const data = JSON.parse(dataFile.asText());
        if (!data.properties || !data.tenants) {
            return { success: false, error: 'Invalid backup file format.' };
        }

        // Clear existing documents and restore from backup
        if (fs.existsSync(documentsPath)) {
            fs.rmSync(documentsPath, { recursive: true, force: true });
        }
        fs.mkdirSync(documentsPath, { recursive: true });

        const docFolder = zip.folder('documents');
        if (docFolder) {
            docFolder.forEach((relativePath, file) => {
                const content = file.asNodeBuffer();
                fs.writeFileSync(path.join(documentsPath, relativePath), content);
            });
        }

        // The renderer will handle saving the restored data to data.json
        return { success: true, data };
    } catch (e) {
        log.error('Restore failed:', e);
        return { success: false, error: e.message };
    }
});


ipcMain.on('open-data-folder', () => shell.showItemInFolder(dataFilePath));

// Documents
ipcMain.handle('upload-file', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({ 
        properties: ['openFile'],
        filters: [{ name: 'Documents', extensions: ['pdf', 'doc', 'docx', 'jpg', 'png'] }]
     });
    if (canceled || filePaths.length === 0) return { success: false };
    const originalPath = filePaths[0];
    const originalName = path.basename(originalPath);
    const fileId = `${uuidv4()}${path.extname(originalPath)}`;
    const newPath = path.join(documentsPath, fileId);
    try {
        fs.copyFileSync(originalPath, newPath);
        return { success: true, fileId, originalName };
    } catch (error) { return { success: false, error: error.message }; }
});
ipcMain.on('open-document', (event, fileId) => {
    const docPath = path.join(documentsPath, fileId);
    if (fs.existsSync(docPath)) {
        shell.openPath(docPath).catch(err => log.error('Failed to open document:', err));
    } else {
        dialog.showErrorBox('File Not Found', 'The requested document could not be found. It may have been moved or deleted.');
    }
});

// CSV Import/Export
ipcMain.handle('import-csv', async (event, type) => {
    const { canceled, filePaths } = await dialog.showOpenDialog({ filters: [{ name: 'CSV', extensions: ['csv'] }] });
    if (canceled || filePaths.length === 0) return { success: false };
    try {
        let buffer = fs.readFileSync(filePaths[0]);
        let csvString;
        // Strip BOM if present
        if (buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
            csvString = buffer.toString('utf8');
        } else {
            csvString = buffer.toString('utf8');
            if (csvString.includes(' ')) {
                log.info('UTF-8 decoding resulted in replacement characters. Trying windows-1255.');
                csvString = iconv.decode(buffer, 'windows-1255');
            }
        }
        const parsed = Papa.parse(csvString, { header: true, skipEmptyLines: true });
        return { success: true, data: parsed.data };
    } catch (error) { return { success: false, error: error.message }; }
});

ipcMain.handle('download-csv-template', async (event, type) => {
    const headers = type === 'tenants'
        ? 'name,id_number,phone,address,monthly_rent,deposit,rent_due_day,contract_start_date,contract_end_date,payment_method,comments'
        : 'address,property_type,electricity_meter,water_meter,comments';

    const { canceled, filePath } = await dialog.showSaveDialog({
        title: `Download ${type} CSV Template`,
        defaultPath: `${type}-template.csv`,
        filters: [{ name: 'CSV Files', extensions: ['csv'] }]
    });

    if (canceled || !filePath) {
        return { success: false, error: 'Download canceled by user.' };
    }

    try {
        // Prepend BOM for better Excel compatibility with UTF-8
        const bom = '\uFEFF';
        fs.writeFileSync(filePath, bom + headers, 'utf8');
        return { success: true, path: filePath };
    } catch (e) {
        log.error('Failed to download CSV template:', e);
        return { success: false, error: e.message };
    }
});

// Notifications & Reminders
ipcMain.on('schedule-reminder', (event, { eventId, reminderDate, title, body }) => {
    const now = new Date().getTime();
    const reminderTime = new Date(reminderDate).getTime();
    const delay = reminderTime - now;

    if (delay > 0 && delay < 2147483647) { // setTimeout has a max delay
        setTimeout(() => {
            const notification = new Notification({ title, body });
            notification.show();
            mainWindow.webContents.send('reminder-fired', eventId);
        }, delay);
    }
});

ipcMain.on('check-for-notifications', (event, { tenants, settings }) => {
    if (!settings || !settings.notifyLeaseExpiry || !tenants) return;
    const today = new Date();
    tenants.forEach(tenant => {
        if (tenant.is_active && tenant.contract_end_date) {
            const endDate = new Date(tenant.contract_end_date);
            const daysUntilExpiry = Math.round((endDate - today) / (1000 * 60 * 60 * 24));
            if (daysUntilExpiry > 0 && daysUntilExpiry <= settings.notifyLeaseDays) {
                new Notification({
                    title: 'Lease Expiry Reminder',
                    body: `The lease for ${tenant.name} is expiring in ${daysUntilExpiry} days on ${formatDate(tenant.contract_end_date)}.`
                }).show();
            }
        }
    });
});

// Context Menu
ipcMain.on('show-context-menu', (event, menuItems) => {
    const template = menuItems.map(item => ({ label: item.label, click: () => event.sender.send('context-menu-command', item.action) }));
    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: BrowserWindow.fromWebContents(event.sender) });
});

// PDF Saving
ipcMain.handle('save-pdf', async (event, { defaultPath, data }) => {
    const { canceled, filePath } = await dialog.showSaveDialog({
        title: 'Save PDF',
        defaultPath: defaultPath,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }]
    });

    if (canceled || !filePath) {
        return { success: false, error: 'Save canceled by user.' };
    }

    try {
        const buffer = Buffer.from(data, 'base64');
        fs.writeFileSync(filePath, buffer);
        shell.openPath(filePath); // Open the file after saving
        return { success: true, path: filePath };
    } catch (e) {
        log.error('Failed to save PDF:', e);
        return { success: false, error: e.message };
    }
});

// --- Contract Generation ---
ipcMain.handle('designate-contract-template', (event, { tenantId, fileId }) => {
    try {
        const data = JSON.parse(fs.readFileSync(dataFilePath, 'utf8'));
        const tenantIndex = data.tenants.findIndex(t => t.id === tenantId);
        if (tenantIndex === -1) return { success: false, error: 'Tenant not found.' };
        
        data.tenants[tenantIndex].contract_template_id = fileId;
        
        fs.writeFileSync(dataFilePath, JSON.stringify(data, null, 2));
        return { success: true, updatedTenant: data.tenants[tenantIndex] };
    } catch (error) {
        log.error('Failed to designate contract template:', error);
        return { success: false, error: error.message };
    }
});

ipcMain.handle('generate-contract', async (event, tenantId) => {
    try {
        const data = JSON.parse(fs.readFileSync(dataFilePath, 'utf8'));
        const tenant = data.tenants.find(t => t.id === tenantId);
        if (!tenant) return { success: false, error: 'Tenant not found.' };
        if (!tenant.contract_template_id) return { success: false, error: 'No contract template designated for this tenant.' };

        const templatePath = path.join(documentsPath, tenant.contract_template_id);
        if (!fs.existsSync(templatePath)) return { success: false, error: 'Template file not found.' };

        const property = data.properties.find(p => p.id === tenant.property_id) || {};

        const content = fs.readFileSync(templatePath, 'binary');
        const zip = new PizZip(content);
        const doc = new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true });

        const templateData = {
            tenant_name: tenant.name,
            tenant_id_number: tenant.id_number,
            tenant_phone: tenant.phone,
            tenant_address: tenant.address,
            property_address: property.address,
            property_type: property.property_type,
            monthly_rent: tenant.monthly_rent,
            deposit: tenant.deposit,
            rent_due_day: tenant.rent_due_day,
            contract_start_date: formatDate(tenant.contract_start_date),
            contract_end_date: formatDate(tenant.contract_end_date),
            current_date: formatDate(new Date())
        };

        doc.render(templateData);

        const buf = doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });

        const { canceled, filePath } = await dialog.showSaveDialog({
            title: 'Save Generated Contract',
            defaultPath: `Contract - ${tenant.name} - ${new Date().toISOString().split('T')[0]}.docx`,
            filters: [{ name: 'Word Document', extensions: ['docx'] }]
        });

        if (!canceled && filePath) {
            fs.writeFileSync(filePath, buf);
            return { success: true, path: filePath };
        }
        return { success: false, error: 'Save canceled by user.' };

    } catch (error) {
        log.error('Failed to generate contract:', error);
        return { success: false, error: error.message };
    }
});

// --- Auto Updater Events ---
autoUpdater.on('update-available', () => mainWindow.webContents.send('update-available'));
autoUpdater.on('update-downloaded', () => mainWindow.webContents.send('update-downloaded'));

ipcMain.on('restart-app', () => {
    autoUpdater.quitAndInstall();
});