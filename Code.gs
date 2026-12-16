/**
 * ระบบตอบรับร่วมงาน (RSVP) และสมุดอวยพร ของ Jah & Tatum
 *
 * ไฟล์นี้วางใน Google Apps Script เท่านั้น ไม่ต้องอัปโหลดขึ้น GitHub
 *
 * วิธีติดตั้ง
 *  1) เปิด Google Sheet ที่จะเก็บข้อมูล แล้วเลือกเมนู ส่วนขยาย > Apps Script
 *  2) ลบโค้ดเดิม วางไฟล์นี้ทั้งหมด แล้วกดบันทึก
 *  3) เลือกฟังก์ชัน setup ที่แถบด้านบน กด "เรียกใช้" และกดอนุญาตสิทธิ์ (ทำครั้งเดียว)
 *  4) กด ทำให้ใช้งานได้ (Deploy) > การทำให้ใช้งานได้รายการใหม่ (New deployment)
 *       ประเภท: เว็บแอป (Web app)
 *       เรียกใช้ในฐานะ (Execute as): ฉัน (Me)
 *       ผู้มีสิทธิ์เข้าถึง (Who has access): ทุกคน (Anyone)
 *  5) คัดลอก URL ที่ลงท้ายด้วย /exec ไปใส่ใน SCRIPT_URL ด้านบนของ index.html
 *  6) อัปโหลด index.html ขึ้น GitHub (Settings > Pages) แล้วส่งคำตอบทดสอบ 1 รายการ
 *
 * สมุดอวยพร: ข้อความของแขกจะอยู่ในแท็บ "คำอวยพร" ติ๊กช่อง "แสดง" แล้วจึงขึ้นบนหน้าเว็บ
 *
 * ถ้าแก้โค้ดภายหลัง: Deploy > จัดการการทำให้ใช้งานได้ > แก้ไข > เวอร์ชันใหม่
 * (ทำแบบนี้ URL จะคงเดิม)
 */

// เว้นว่างได้ ถ้าเปิด Apps Script จากในชีตตามข้อ 1
// ถ้าสร้างสคริปต์แยกต่างหาก ให้ใส่รหัสชีต (ส่วนที่อยู่ระหว่าง /d/ กับ /edit ใน URL)
const SPREADSHEET_ID = '';

// ชื่อแท็บที่จะบันทึก (ถ้ายังไม่มี สคริปต์จะสร้างให้)
const SHEET_NAME = 'RSVP';

const HEADERS = ['Timestamp', 'ชื่อ-นามสกุล', 'เบอร์โทร', 'อีเมล', 'จำนวนผู้เข้าร่วม', 'สถานะ', 'หมายเหตุ', 'ความต้องการพิเศษ'];
const STATUS = { yes: 'ยืนยันเข้าร่วม', no: 'ไม่สะดวกเข้าร่วม', maybe: 'อาจจะ' };
const MAX_GUESTS = 10;

// สมุดอวยพร: แยกแท็บ เพื่อไม่ให้ข้อมูลติดต่อของแขกถูกส่งออกไปหน้าเว็บ
const WISH_SHEET = 'คำอวยพร';
const WISH_HEADERS = ['Timestamp', 'ชื่อ', 'คำอวยพร', 'แสดง'];
const AUTO_APPROVE = false; // false = เจ้าภาพติ๊ก "แสดง" ก่อน ข้อความจึงขึ้นหน้าเว็บ

/** รับข้อมูลจากฟอร์ม (POST) */
function doPost(e) {
  try {
    const body = e && e.postData && e.postData.contents;
    if (!body) return reply_(false, 'ไม่พบข้อมูลที่ส่งมา');
    if (body.length > 10000) return reply_(false, 'ข้อมูลยาวเกินไป');

    let data;
    try {
      data = JSON.parse(body);
    } catch (parseError) {
      return reply_(false, 'รูปแบบข้อมูลไม่ถูกต้อง');
    }
    if (!data || typeof data !== 'object') return reply_(false, 'รูปแบบข้อมูลไม่ถูกต้อง');

    // ช่องดักบอต: ตอบว่าสำเร็จแต่ไม่บันทึก
    if (data.website) return reply_(true, 'บันทึกแล้ว');

    const row = validate_(data);
    if (row.error) return reply_(false, row.error);

    // ล็อกไว้กันสองคนส่งพร้อมกันแล้วข้อมูลชนกัน
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      // กดส่งซ้ำด้วยข้อมูลเดิม (เช่น สัญญาณหลุด) จะไม่เพิ่มแถว จำไว้ 6 ชั่วโมง
      const cache = CacheService.getScriptCache();
      const key = data.id ? 'rsvp-' + String(data.id).slice(0, 60) : '';
      if (key && cache.get(key)) return reply_(true, 'บันทึกคำตอบไว้แล้ว');

      getSheet_().appendRow([
        new Date(),
        asText_(row.name),
        "'" + row.phone,          // เก็บเป็นข้อความ เลข 0 ตัวหน้าไม่หาย
        asText_(row.email),
        row.guests,
        row.status,
        asText_(row.message),
        asText_(row.special)
      ]);
      SpreadsheetApp.flush();
      if (key) cache.put(key, '1', 21600);
      // คำตอบรับบันทึกแล้ว ถ้าสมุดอวยพรมีปัญหา ไม่ให้แขกเห็นว่าส่งไม่สำเร็จ
      if (row.message) {
        try { addWish_(row.name, row.message); } catch (wishError) { console.error(wishError); }
      }
    } finally {
      lock.releaseLock();
    }
    return reply_(true, 'บันทึกคำตอบรับเรียบร้อย');
  } catch (error) {
    // ดูรายละเอียดได้ที่เมนู การดำเนินการ (Executions) ของ Apps Script
    console.error(error && error.stack ? error.stack : error);
    return reply_(false, 'ระบบบันทึกข้อมูลขัดข้อง กรุณาลองใหม่อีกครั้ง');
  }
}

/** หน้าเว็บขอคำอวยพรที่อนุมัติแล้ว / เปิด URL /exec ในเบราว์เซอร์เพื่อตรวจว่า deploy สำเร็จ */
function doGet(e) {
  if (!e || !e.parameter || e.parameter.action !== 'wishes') return reply_(true, 'ระบบ RSVP พร้อมใช้งาน');
  try {
    // ส่งออกเฉพาะชื่อกับข้อความของแถวที่อนุมัติ ไม่มีเบอร์โทรหรืออีเมล
    const wishes = getWishSheet_().getDataRange().getValues().slice(1)
      .filter(function (r) { return r[3] === true && r[2]; })
      .reverse().slice(0, 100)
      .map(function (r) { return { name: String(r[1]), message: String(r[2]) }; });
    return reply_(true, 'ok', { wishes: wishes });
  } catch (error) {
    console.error(error);
    return reply_(false, 'โหลดคำอวยพรไม่ได้');
  }
}

/** เรียกครั้งเดียวจากหน้า Apps Script เพื่ออนุญาตสิทธิ์และสร้างหัวตาราง */
function setup() {
  getSheet_();
  getWishSheet_();
}

function getWishSheet_() {
  const book = SPREADSHEET_ID ? SpreadsheetApp.openById(SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  const sheet = book.getSheetByName(WISH_SHEET) || book.insertSheet(WISH_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(WISH_HEADERS);
    sheet.getRange(1, 1, 1, WISH_HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function addWish_(name, message) {
  const sheet = getWishSheet_();
  sheet.appendRow([new Date(), asText_(name), asText_(message), false]);
  const cell = sheet.getRange(sheet.getLastRow(), 4);
  cell.insertCheckboxes();
  if (AUTO_APPROVE) cell.setValue(true);
}

/** ตรวจข้อมูลซ้ำฝั่งเซิร์ฟเวอร์ (ไม่เชื่อข้อมูลจากหน้าเว็บอย่างเดียว) */
function validate_(data) {
  const clean = function (v, max) { return String(v == null ? '' : v).trim().slice(0, max); };

  const name = clean(data.name, 120);
  if (name.length < 2) return { error: 'กรุณากรอกชื่อ-นามสกุล' };

  const phone = clean(data.phone, 20).replace(/[\s\-().]/g, '').replace(/^\+?66(?=\d{8,9}$)/, '0');
  if (!/^0[689]\d{8}$/.test(phone) && !/^0[2-57]\d{7}$/.test(phone)) return { error: 'เบอร์โทรศัพท์ไม่ถูกต้อง' };

  const email = clean(data.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: 'รูปแบบอีเมลไม่ถูกต้อง' };

  if (!Object.prototype.hasOwnProperty.call(STATUS, data.status)) return { error: 'กรุณาเลือกสถานะการเข้าร่วม' };

  let guests = 0;
  if (data.status !== 'no') {
    guests = Number(data.guests);
    if (!Number.isInteger(guests) || guests < 1 || guests > MAX_GUESTS) return { error: 'จำนวนผู้เข้าร่วมไม่ถูกต้อง' };
  }

  return {
    name: name,
    phone: phone,
    email: email,
    guests: guests,
    status: STATUS[data.status],
    message: clean(data.message, 500),
    special: data.status === 'no' ? '' : clean(data.special, 200)
  };
}

/** กันข้อความที่ขึ้นต้นเหมือนสูตรถูกคำนวณในชีต */
function asText_(value) {
  return /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
}

/** เปิดแท็บที่ใช้บันทึก สร้างแท็บและหัวตารางให้ถ้ายังไม่มี */
function getSheet_() {
  const book = SPREADSHEET_ID ? SpreadsheetApp.openById(SPREADSHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
  if (!book) throw new Error('ไม่พบ Google Sheet: ใส่ SPREADSHEET_ID หรือเปิดสคริปต์จากในชีต');

  const sheet = book.getSheetByName(SHEET_NAME) || book.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
  } else {
    // ถ้าแท็บนี้มีหัวตารางแบบอื่นอยู่ ให้หยุด จะได้ไม่บันทึกผิดคอลัมน์
    const current = sheet.getRange(1, 1, 1, HEADERS.length).getValues()[0];
    if (current.join('|') !== HEADERS.join('|')) {
      throw new Error('หัวตารางในแท็บ ' + SHEET_NAME + ' ไม่ตรง ให้เปลี่ยน SHEET_NAME เป็นชื่อใหม่');
    }
  }
  return sheet;
}

/** ตอบกลับเป็น JSON */
function reply_(success, message, extra) {
  return ContentService
    .createTextOutput(JSON.stringify(Object.assign({ success: success, message: message }, extra)))
    .setMimeType(ContentService.MimeType.JSON);
}
