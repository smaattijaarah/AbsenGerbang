/**
 * Local Storage & Cache Manager
 * Offline-first, fast lookup, and student search for manual recording.
 */
class StorageService {
  constructor() {
    this.KEYS = {
      SETTINGS: 'fast_scanner_settings',
      ATTENDANCE: 'fast_scanner_attendance_today',
      MASTER_STUDENTS: 'fast_scanner_students_master',
      LAST_ACTIVE_DATE: 'fast_scanner_active_date',
      AUTH_SESSION: 'fast_scanner_guard_session',
      USERS: 'fast_scanner_app_users',
      POINT_CATEGORIES: 'fast_scanner_point_categories'
    };

    this.defaultSettings = {
      // Guard Security
      guardPin: '1234',
      defaultGuardName: 'Penjaga Sekolah',

      // Time & Violation Rules (Presensi Masuk & Pulang)
      jamMasukMulai: '06:00',
      jamMasuk: '06:00',
      jamToleransi: '06:40',
      jamMasukSelesai: '08:00',
      jamPulangMulai: '15:00',
      jamPulangSelesai: '18:00',
      lockOncePerDay: true,
      poinPelanggaran: 1,
      poinTanpaKartu: 2,
      kategoriTerlambat: 'Terlambat hadir di sekolah lebih dari 10 menit.',
      kategoriTanpaKartu: 'Tidak Membawa ID Card/Kartu Pelajar',
      cooldownMinutes: 1,
      soundEnabled: true,
      ttsEnabled: true,
      ttsVoiceURI: '',
      ttsSpeed: 0.95,
      ttsTemplateMasuk: 'Terima kasih, {nama}!',
      ttsTemplateTerlambat: 'Perhatian, {nama}, Anda terlambat.',
      ttsTemplatePulang: 'Terima kasih, {nama}, selamat jalan.',
      
      // Firebase
      fbApiKey: 'AIzaSyDLcPCW7xXGfmA87CFesl6t4Xm0yWoED1Y',
      fbDatabaseUrl: 'https://scanneratj-default-rtdb.asia-southeast1.firebasedatabase.app',
      fbProjectId: 'scanneratj',
      fbRootPath: 'presensi_harian',
      
      // Google Sheets / Apps Script
      gasUrl: 'https://script.google.com/macros/s/AKfycbyJ9Gr6wthsSugA5tAXddicoX3fPMqgOyc0r-Qf1Ed4qqjxz8ydlNHI2Tngng7668G1SA/exec',
      spreadsheetId: '1yI2xlcES-0-lL_v70GD-P5f388waNsk7iELgAUJWAd0',
      sheetName: 'catatan_poin',
      syncInterval: 5
    };

    this.checkDayRollover();
  }

  getPointCategories() {
    try {
      const raw = localStorage.getItem(this.KEYS.POINT_CATEGORIES);
      return raw ? JSON.parse(raw) : [];
    } catch (_) {
      return [];
    }
  }

  savePointCategories(cats) {
    if (Array.isArray(cats)) {
      localStorage.setItem(this.KEYS.POINT_CATEGORIES, JSON.stringify(cats));
    }
  }

  getScanMode() {
    const saved = sessionStorage.getItem('fast_scanner_active_mode');
    if (saved === 'masuk' || saved === 'pulang' || saved === 'izin_keluar' || saved === 'izin_masuk') return saved;
    const s = this.getSettings();
    const d = new Date();
    const curHM = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const pulangMulai = s.jamPulangMulai || '15:00';
    return (curHM >= pulangMulai) ? 'pulang' : 'masuk';
  }

  saveScanMode(mode) {
    if (mode === 'masuk' || mode === 'pulang' || mode === 'izin_keluar' || mode === 'izin_masuk') {
      sessionStorage.setItem('fast_scanner_active_mode', mode);
    }
  }

  getTodayString() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  checkDayRollover() {
    const today = this.getTodayString();
    const lastDate = localStorage.getItem(this.KEYS.LAST_ACTIVE_DATE);
    if (lastDate && lastDate !== today) {
      localStorage.setItem(`fast_scanner_archive_${lastDate}`, localStorage.getItem(this.KEYS.ATTENDANCE) || '[]');
      localStorage.setItem(this.KEYS.ATTENDANCE, '[]');
    }
    localStorage.setItem(this.KEYS.LAST_ACTIVE_DATE, today);
  }

  getDeviceId() {
    let id = localStorage.getItem('fast_scanner_device_id');
    if (!id) {
      id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 8);
      localStorage.setItem('fast_scanner_device_id', id);
    }
    return id;
  }

  // --- USER & ADMIN MANAGEMENT (CACHED FROM GOOGLE SHEETS) ---
  getUsers() {
    try {
      const raw = localStorage.getItem(this.KEYS.USERS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch (_) {}
    return [
      { username: 'admin', name: 'Administrator', pin: '123456', role: 'admin', status: 'Aktif', allowedDays: 'Semua Hari', devices: [] },
      { username: 'penjaga', name: 'Petugas Piket', pin: '1234', role: 'petugas', status: 'Aktif', allowedDays: 'Semua Hari', devices: [] }
    ];
  }

  setUsers(usersList) {
    if (Array.isArray(usersList)) {
      localStorage.setItem(this.KEYS.USERS, JSON.stringify(usersList));
    }
  }

  findUser(username, pin) {
    const list = this.getUsers();
    const uClean = String(username || '').trim().toLowerCase();
    const pinClean = String(pin || '').trim();
    return list.find(u => 
      String(u.username || '').toLowerCase() === uClean && 
      String(u.pin || '').trim() === pinClean && 
      String(u.status || 'Aktif').toLowerCase() !== 'nonaktif'
    );
  }

  validateUserLogin(username, pin) {
    const user = this.findUser(username, pin);
    if (!user) {
      return { success: false, reason: 'not_found', message: 'Nama Pengguna atau PIN salah. Silakan periksa kembali.' };
    }

    // 1. Validasi Hari Piket (kecuali Admin)
    if (user.role !== 'admin' && user.allowedDays && user.allowedDays !== 'Semua Hari') {
      const daysIndo = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
      const todayIndo = daysIndo[new Date().getDay()];
      const rawDays = String(user.allowedDays).toLowerCase();

      let isAllowed = false;
      if (rawDays.includes('semua hari')) {
        isAllowed = true;
      } else if (rawDays.includes('senin - jumat') || rawDays.includes('senin s.d. jumat')) {
        isAllowed = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat'].includes(todayIndo);
      } else if (rawDays.includes('senin - sabtu') || rawDays.includes('senin s.d. sabtu')) {
        isAllowed = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'].includes(todayIndo);
      } else {
        const parts = rawDays.split(',').map(s => s.trim());
        isAllowed = parts.some(p => p === todayIndo.toLowerCase() || todayIndo.toLowerCase().includes(p));
      }

      if (!isAllowed) {
        return {
          success: false,
          reason: 'day_restricted',
          message: `⛔ Akses Ditolak: Akun "${user.username}" hanya dijadwalkan piket pada hari ${user.allowedDays}. Hari ini adalah hari ${todayIndo}.`
        };
      }
    }

    // 2. Validasi Batas Maksimal 2 Perangkat
    const deviceId = this.getDeviceId();
    let userDevices = [];
    if (Array.isArray(user.devices)) {
      userDevices = [...user.devices];
    } else if (typeof user.devices === 'string' && user.devices.trim()) {
      userDevices = user.devices.split(',').map(s => s.trim()).filter(Boolean);
    }

    if (user.role !== 'admin') {
      if (!userDevices.includes(deviceId)) {
        if (userDevices.length >= 2) {
          return {
            success: false,
            reason: 'device_limit',
            message: `📱 Akses Ditolak: Akun "${user.username}" sudah dipakai di 2 perangkat berbeda. Hubungi Admin untuk reset perangkat.`
          };
        } else {
          userDevices.push(deviceId);
          user.devices = userDevices;
          this.saveUserLocal(user);
        }
      }
    } else {
      if (!userDevices.includes(deviceId) && userDevices.length < 2) {
        userDevices.push(deviceId);
        user.devices = userDevices;
        this.saveUserLocal(user);
      }
    }

    return { success: true, user: user, newDeviceRegistered: userDevices.includes(deviceId) };
  }

  resetUserDevicesLocal(username) {
    const list = this.getUsers();
    const targetU = String(username || '').trim().toLowerCase();
    const idx = list.findIndex(u => String(u.username || '').toLowerCase() === targetU);
    if (idx >= 0) {
      list[idx].devices = [];
      this.setUsers(list);
      return true;
    }
    return false;
  }

  saveUserLocal(userObj) {
    const list = this.getUsers();
    const targetU = String(userObj.username || '').trim().toLowerCase();
    const idx = list.findIndex(u => String(u.username || '').toLowerCase() === targetU);
    if (idx >= 0) {
      list[idx] = { ...list[idx], ...userObj };
    } else {
      list.push(userObj);
    }
    this.setUsers(list);
  }

  deleteUserLocal(username) {
    const targetU = String(username || '').trim().toLowerCase();
    const list = this.getUsers().filter(u => String(u.username || '').toLowerCase() !== targetU);
    this.setUsers(list);
  }

  // --- AUTH SESSION ---
  getGuardSession() {
    try {
      const raw = sessionStorage.getItem(this.KEYS.AUTH_SESSION);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  saveGuardSession(userOrName) {
    let sessionData;
    if (typeof userOrName === 'object' && userOrName !== null) {
      sessionData = {
        username: userOrName.username || 'penjaga',
        guardName: userOrName.name || userOrName.username || 'Petugas',
        role: userOrName.role || 'petugas',
        loginTime: Date.now()
      };
    } else {
      sessionData = {
        username: 'penjaga',
        guardName: userOrName || 'Petugas',
        role: 'petugas',
        loginTime: Date.now()
      };
    }
    sessionStorage.setItem(this.KEYS.AUTH_SESSION, JSON.stringify(sessionData));
  }

  clearGuardSession() {
    sessionStorage.removeItem(this.KEYS.AUTH_SESSION);
  }

  // --- SETTINGS ---
  getSettings() {
    try {
      const raw = localStorage.getItem(this.KEYS.SETTINGS);
      if (!raw) return { ...this.defaultSettings };
      const parsed = JSON.parse(raw);
      const res = { ...this.defaultSettings, ...parsed };
      // Permanenkan URL GAS & Spreadsheet ID terbaru agar tidak tertimpa cache browser lama
      res.gasUrl = this.defaultSettings.gasUrl;
      res.spreadsheetId = this.defaultSettings.spreadsheetId;
      if (!res.fbApiKey || res.fbApiKey.trim() === '') {
        res.fbApiKey = this.defaultSettings.fbApiKey;
      }
      if (!res.fbDatabaseUrl || res.fbDatabaseUrl.trim() === '') {
        res.fbDatabaseUrl = this.defaultSettings.fbDatabaseUrl;
      }
      if (!res.fbProjectId || res.fbProjectId.trim() === '') {
        res.fbProjectId = this.defaultSettings.fbProjectId;
      }
      if (!res.kategoriTanpaKartu || res.kategoriTanpaKartu === 'Tidak membawa ID Card') {
        res.kategoriTanpaKartu = 'Tidak Membawa ID Card/Kartu Pelajar';
      }
      return res;
    } catch (e) {
      return { ...this.defaultSettings };
    }
  }

  saveSettings(newSettings) {
    const merged = { ...this.getSettings(), ...newSettings };
    localStorage.setItem(this.KEYS.SETTINGS, JSON.stringify(merged));
    return merged;
  }

  // --- ATTENDANCE RECORDS ---
  getTodayRecords() {
    try {
      const raw = localStorage.getItem(this.KEYS.ATTENDANCE);
      return raw ? JSON.parse(raw) : [];
    } catch (e) {
      return [];
    }
  }

  saveTodayRecords(records) {
    localStorage.setItem(this.KEYS.ATTENDANCE, JSON.stringify(records));
  }

  addRecord(record) {
    const records = this.getTodayRecords();
    records.unshift(record);
    this.saveTodayRecords(records);
    return records;
  }

  updateRecordSyncStatus(recordId, target, status) {
    const records = this.getTodayRecords();
    const idx = records.findIndex(r => r.id === recordId);
    if (idx !== -1) {
      if (target === 'gas') records[idx].syncedToGas = status;
      if (target === 'firebase') records[idx].syncedToFirebase = status;
      this.saveTodayRecords(records);
    }
  }

  getPendingGasSync() {
    const records = this.getTodayRecords();
    return records.filter(r => !r.syncedToGas);
  }

  markGasSynced(recordIds) {
    const set = new Set(recordIds);
    const records = this.getTodayRecords();
    let changed = false;
    records.forEach(r => {
      if (set.has(r.id) && !r.syncedToGas) {
        r.syncedToGas = true;
        changed = true;
      }
    });
    if (changed) {
      this.saveTodayRecords(records);
    }
  }

  clearTodayRecords() {
    localStorage.setItem(this.KEYS.ATTENDANCE, '[]');
  }

  /**
   * Menggabungkan data presensi dari Google Sheets (Cloud) ke penyimpanan lokal.
   * Mendukung sinkronisasi real-time 2 arah antara akun Petugas & Admin.
   * Mencegah siswa absen ganda di akun/perangkat berbeda.
   */
  mergeTodayRecords(incomingRecords, options = {}) {
    if (!Array.isArray(incomingRecords) || incomingRecords.length === 0) {
      return { addedCount: 0, totalCount: this.getTodayRecords().length };
    }
    const isFromFirebase = options && options.source === 'firebase';

    const currentRecords = this.getTodayRecords();
    let addedCount = 0;
    let changed = false;

    // Helper key generator (NISN tanpa 0 di depan + mode)
    const makeKey = (r) => {
      const cleanNisn = String(r.nisn || '').replace(/^'+/, '').trim().replace(/^0+/, '');
      if (r.mode === 'izin_keluar' || r.status === 'Izin Keluar') {
        const hhmm = String(r.time || '').slice(0, 5);
        return `${cleanNisn}_izin_keluar_${hhmm}`;
      }
      if (r.mode === 'izin_masuk' || r.status === 'Izin Masuk') {
        const hhmm = String(r.time || '').slice(0, 5);
        return `${cleanNisn}_izin_masuk_${hhmm}`;
      }
      const mode = (r.mode === 'pulang' || r.type === 'Pulang' || r.status === 'Pulang') ? 'pulang' : 'masuk';
      return `${cleanNisn}_${mode}`;
    };

    // Index existing local records by key
    const localMap = new Map();
    currentRecords.forEach((r, idx) => {
      const key = makeKey(r);
      if (key && !localMap.has(key)) {
        localMap.set(key, { record: r, index: idx });
      }
    });

    // Merge incoming cloud records
    incomingRecords.forEach(cloudRec => {
      const key = makeKey(cloudRec);
      if (!key) return;

      if (localMap.has(key)) {
        const existing = localMap.get(key).record;
        // Tandai sudah tersinkron ke GAS HANYA jika berasal dari Google Sheets,
        // atau jika record di Firebase memang sudah berstatus syncedToGas === true.
        if (!existing.syncedToGas && (!isFromFirebase || cloudRec.syncedToGas === true)) {
          existing.syncedToGas = true;
          changed = true;
        }
        // Lengkapi data lokal jika server punya data poin / tanpa kartu / status lebih spesifik
        if (cloudRec.withoutCard && !existing.withoutCard) {
          existing.withoutCard = true;
          changed = true;
        }
        if (typeof cloudRec.points === 'number' && cloudRec.points > (existing.points || 0)) {
          existing.points = cloudRec.points;
          changed = true;
        }
        const cloudKetLower = String(cloudRec.keterangan || '').toLowerCase();
        const cloudKetPoinLower = String(cloudRec.keteranganPoin || '').toLowerCase();
        const serverIsTidakScan = (
          cloudRec.status === 'Tidak Scan' || 
          cloudRec.status === 'Belum Scan' || 
          cloudRec.status === 'Alpa' || 
          cloudRec.status === 'Alpha' || 
          cloudRec.status === 'Tidak Hadir' || 
          cloudRec.keterangan === 'Tidak Scan' ||
          cloudKetLower.indexOf('tidak masuk') !== -1 ||
          cloudKetLower.indexOf('alpha') !== -1 ||
          cloudKetLower.indexOf('alpa') !== -1 ||
          cloudKetLower.indexOf('tanpa keterangan') !== -1 ||
          cloudKetLower.indexOf('tidak scan') !== -1 ||
          cloudKetPoinLower.indexOf('tidak masuk') !== -1 ||
          cloudKetPoinLower.indexOf('alpha') !== -1 ||
          cloudKetPoinLower.indexOf('alpa') !== -1
        );

        if (serverIsTidakScan) {
          if (existing.status !== 'Tidak Scan') {
            existing.status = 'Tidak Scan';
            existing.type = 'Tidak Hadir';
            existing.keterangan = cloudRec.keterangan || 'Tidak Scan';
            existing.points = 0;
            existing.time = '-';
            changed = true;
          }
        } else if (cloudRec.status && cloudRec.status !== existing.status) {
          const isReallyLate = (
            cloudRec.status === 'Terlambat' ||
            cloudKetLower.indexOf('terlambat') !== -1 ||
            cloudKetLower.indexOf('kesiangan') !== -1 ||
            cloudKetLower.indexOf('telat') !== -1
          );
          if (isReallyLate && existing.status !== 'Pulang') {
            existing.status = 'Terlambat';
            existing.type = 'Pelanggaran';
            existing.keterangan = cloudRec.keterangan || 'Terlambat';
            changed = true;
          }
        }
      } else {
        // Data presensi berasal dari akun/perangkat lain (misal Petugas absen, ditarik ke Admin)
        const cleanNisn = String(cloudRec.nisn || '').replace(/^'+/, '').trim();
        const isIzinKeluar = (cloudRec.mode === 'izin_keluar' || cloudRec.status === 'Izin Keluar');
        const isIzinMasuk = (cloudRec.mode === 'izin_masuk' || cloudRec.status === 'Izin Masuk');
        const mode = isIzinKeluar ? 'izin_keluar' : (isIzinMasuk ? 'izin_masuk' : ((cloudRec.mode === 'pulang' || cloudRec.type === 'Pulang' || cloudRec.status === 'Pulang') ? 'pulang' : 'masuk'));
        const cloudKetLower = String(cloudRec.keterangan || '').toLowerCase();
        const cloudKetPoinLower = String(cloudRec.keteranganPoin || '').toLowerCase();
        const isTidakScan = (
          cloudRec.status === 'Tidak Scan' || 
          cloudRec.status === 'Belum Scan' || 
          cloudRec.status === 'Alpa' || 
          cloudRec.status === 'Alpha' || 
          cloudRec.status === 'Tidak Hadir' || 
          cloudRec.keterangan === 'Tidak Scan' ||
          cloudKetLower.indexOf('tidak masuk') !== -1 ||
          cloudKetLower.indexOf('alpha') !== -1 ||
          cloudKetLower.indexOf('alpa') !== -1 ||
          cloudKetLower.indexOf('tanpa keterangan') !== -1 ||
          cloudKetLower.indexOf('tidak scan') !== -1 ||
          cloudKetLower.indexOf('belum scan') !== -1 ||
          cloudKetPoinLower.indexOf('tidak masuk') !== -1 ||
          cloudKetPoinLower.indexOf('alpha') !== -1 ||
          cloudKetPoinLower.indexOf('alpa') !== -1
        );
        const isPulang = (mode === 'pulang');
        const isLate = !isTidakScan && !isPulang && !isIzinKeluar && !isIzinMasuk && (
          cloudRec.status === 'Terlambat' ||
          cloudKetLower.indexOf('terlambat') !== -1 ||
          cloudKetLower.indexOf('kesiangan') !== -1 ||
          cloudKetLower.indexOf('telat') !== -1
        );

        let recStatus = 'Tepat Waktu';
        let recType = 'Hadir';
        let recKet = 'Tepat Waktu';
        let recPoints = 0;
        let recTime = cloudRec.time || '07:00:00';

        if (isIzinKeluar) {
          recStatus = 'Izin Keluar';
          recType = 'Izin';
          recKet = cloudRec.keterangan || 'Izin Keluar Sekolah';
          recPoints = 0;
        } else if (isIzinMasuk) {
          recStatus = 'Izin Masuk';
          recType = 'Izin';
          recKet = cloudRec.keterangan || 'Izin Masuk / Kembali';
          recPoints = 0;
        } else if (isPulang) {
          recStatus = 'Pulang';
          recType = 'Pulang';
          recKet = cloudRec.keterangan || 'Presensi Pulang Sekolah';
          recPoints = 0;
        } else if (isTidakScan) {
          recStatus = 'Tidak Scan';
          recType = 'Tidak Hadir';
          recKet = cloudRec.keterangan || 'Tidak Scan';
          recTime = '-';
          recPoints = 0;
        } else if (isLate) {
          recStatus = 'Terlambat';
          recType = 'Pelanggaran';
          recKet = cloudRec.keterangan || 'Terlambat';
          recPoints = typeof cloudRec.points === 'number' ? cloudRec.points : 1;
        } else {
          recStatus = 'Tepat Waktu';
          recType = 'Hadir';
          recKet = cloudRec.keterangan || 'Tepat Waktu';
          recPoints = 0;
        }

        const newLocalRecord = {
          id: cloudRec.id || `gas_${cleanNisn}_${mode}_${Date.now()}`,
          nisn: cleanNisn,
          name: cloudRec.name || `Siswa (${cleanNisn})`,
          class: cloudRec.class || 'Umum',
          timestamp: cloudRec.timestamp || Date.now(),
          date: cloudRec.date || this.getTodayString(),
          time: cloudRec.time || (isTidakScan ? '-' : '07:00:00'),
          mode: mode,
          type: recType,
          status: recStatus,
          keterangan: recKet,
          withoutCard: !!cloudRec.withoutCard,
          points: recPoints,
          guardName: cloudRec.guardName || cloudRec.guardUsername || 'petugas',
          guardUsername: cloudRec.guardUsername || 'petugas',
          waktuInput: cloudRec.waktuInput || `${cloudRec.date || this.getTodayString()} ${cloudRec.time || '07:00:00'}`,
          syncedToGas: isFromFirebase ? !!cloudRec.syncedToGas : true,
          syncedToFirebase: true,
          source: cloudRec.source || (isFromFirebase ? 'firebase_sync' : 'gas_sync')
        };

        currentRecords.push(newLocalRecord);
        localMap.set(key, { record: newLocalRecord, index: currentRecords.length - 1 });
        addedCount++;
        changed = true;
      }
    });

    if (changed) {
      // Urutkan presensi: paling baru di urutan teratas
      currentRecords.sort((a, b) => {
        const timeA = String(a.waktuInput || a.time || '');
        const timeB = String(b.waktuInput || b.time || '');
        return timeB.localeCompare(timeA);
      });

      this.saveTodayRecords(currentRecords);
    }

    return { addedCount, totalCount: currentRecords.length };
  }

  // --- MASTER STUDENTS (NISN -> { name, class }) ---
  getMasterStudents() {
    try {
      const raw = localStorage.getItem(this.KEYS.MASTER_STUDENTS);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }

  saveMasterStudents(map) {
    const normalized = { ...map };
    for (const k in map) {
      const clean = String(k).trim();
      const noZero = clean.replace(/^0+/, '');
      if (noZero && !normalized[noZero]) {
        normalized[noZero] = map[k];
      }
      if (clean.length === 9 && !clean.startsWith('0')) {
        normalized['0' + clean] = map[k];
      }
    }
    localStorage.setItem(this.KEYS.MASTER_STUDENTS, JSON.stringify(normalized));
  }

  lookupStudent(nisn) {
    const cleanNisn = String(nisn || '').trim();
    const master = this.getMasterStudents();
    if (master[cleanNisn]) {
      return master[cleanNisn];
    }
    
    // Fallback pencocokan format tanpa 0 di depan (contoh 0104020357 vs 104020357)
    const noLeading = cleanNisn.replace(/^0+/, '');
    if (noLeading && master[noLeading]) {
      return master[noLeading];
    }
    for (const k in master) {
      if (String(k).replace(/^0+/, '') === noLeading) {
        return master[k];
      }
    }

    return {
      name: `Siswa (${cleanNisn})`,
      class: 'Umum / Terdaftar',
      isDefault: true
    };
  }

  /**
   * Search master student by Name or NISN for autocomplete
   */
  searchStudents(query) {
    const q = String(query || '').toLowerCase().trim();
    if (!q) return [];

    const master = this.getMasterStudents();
    const results = [];

    for (const [nisn, info] of Object.entries(master)) {
      const name = (info.name || '').toLowerCase();
      const sClass = (info.class || '').toLowerCase();

      if (nisn.includes(q) || name.includes(q) || sClass.includes(q)) {
        results.push({
          nisn: nisn,
          name: info.name,
          class: info.class || '-'
        });
        if (results.length >= 8) break; // limit to 8 suggestions
      }
    }

    return results;
  }

  importCsvMaster(csvText) {
    const lines = csvText.split(/\r?\n/).filter(line => line.trim().length > 0);
    if (lines.length === 0) return 0;

    const master = this.getMasterStudents();
    let count = 0;

    let startIdx = 0;
    const firstLine = lines[0].toLowerCase();
    if (firstLine.includes('nisn') || firstLine.includes('nama')) {
      startIdx = 1;
    }

    for (let i = startIdx; i < lines.length; i++) {
      const parts = lines[i].split(',').map(s => s.trim().replace(/^["']|["']$/g, ''));
      if (parts.length >= 1 && parts[0]) {
        const nisn = parts[0];
        const name = parts[1] || `Siswa ${nisn}`;
        const studentClass = parts[2] || '-';
        master[nisn] = { name, class: studentClass };
        count++;
      }
    }

    this.saveMasterStudents(master);
    return count;
  }

  // --- EXPORT TO CSV ---
  exportTodayToCsv() {
    const records = this.getTodayRecords();
    if (records.length === 0) return null;

    const headers = [
      'ID Log',
      'NISN',
      'Nama Siswa',
      'Kelas',
      'Tanggal',
      'Jam Scan',
      'Status Waktu',
      'Bawa Kartu?',
      'Total Poin Pelanggaran',
      'Dicatat Oleh',
      'Status Sync'
    ];

    const rows = records.map(r => [
      `"${r.id}"`,
      `"${r.nisn}"`,
      `"${r.name || ''}"`,
      `"${r.class || ''}"`,
      `"${r.date}"`,
      `"${r.time}"`,
      `"${r.status}"`,
      r.withoutCard ? '"TIDAK_BAWA_KARTU"' : '"BAWA_KARTU"',
      r.points || 0,
      `"${r.guardName || 'Petugas'}"`,
      r.syncedToGas ? 'SUDAH_SYNC' : 'PENDING'
    ]);

    return [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
  }
}

window.storageService = new StorageService();
