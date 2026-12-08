import ListLoading from '@/components/ui/ListLoading'

// בזמן שדף באזור המפתחים נטען מ-GitHub (עד כמה שניות במטמון קר): הכותרת והלשוניות (layout) כבר מוצגות,
// ובמקום התוכן — שלד של רשימה, מוכרז לקורא המסך.
export default function DevelopersLoading() {
  return <ListLoading rows={4} label="טוען נתונים מ-GitHub…" />
}
