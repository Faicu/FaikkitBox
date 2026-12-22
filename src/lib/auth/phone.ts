// Formatul numărului de telefon (WhatsApp) — aceeași regulă la înregistrare și
// la modificarea de către admin. Doar format, fără confirmare prin SMS.

export const PHONE_FORMAT_ERROR =
  "Număr de telefon invalid. Scrie un mobil românesc (07xx xxx xxx) sau un număr cu prefix de țară (+…).";

// Mobil românesc („07…”, „+407…”, „00407…”) ori număr străin cu prefix de
// țară. Spațiile, punctele, cratimele și parantezele sunt doar separatori.
export function isValidPhone(phone: string): boolean {
  const compact = phone.trim().replace(/[\s().-]/g, "");
  if (/^07\d{8}$/.test(compact)) return true;
  const international = compact.match(/^(?:\+|00)([1-9]\d{7,14})$/)?.[1];
  if (!international) return false;
  return international.startsWith("40") ? /^407\d{8}$/.test(international) : true;
}
