// Öffentliche Konfiguration. Hier stehen KEINE Geheimnisse:
// Die Supabase-URL und der „publishable"/anon-Key sind für den Browser gedacht.
// Geschützt wird alles durch Login + Row Level Security in der Datenbank.
export const config = {
  supabaseUrl: '',          // z. B. 'https://abcdefgh.supabase.co'
  supabaseKey: '',          // „Publishable key" (sb_publishable_…) bzw. anon key
  timezone: 'Europe/Berlin',
  year: new Date().getFullYear()
};
