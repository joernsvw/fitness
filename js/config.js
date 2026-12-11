// Öffentliche Konfiguration. Hier stehen KEINE Geheimnisse:
// Die Supabase-URL und der „publishable"/anon-Key sind für den Browser gedacht.
// Geschützt wird alles durch Login + Row Level Security in der Datenbank.
export const config = {
  supabaseUrl: 'https://gipkeigytjuoodhjcuyr.supabase.co',
  supabaseKey: 'sb_publishable_ynnahPuf0AdE6dLfpFV6QA_V7ZE-ynu',  // öffentlicher Publishable key
  timezone: 'Europe/Berlin',
  year: new Date().getFullYear()
};
