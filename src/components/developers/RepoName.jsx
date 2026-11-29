import Ltr from '@/components/ui/Ltr'

/**
 * שם מאגר בשורה: השם המוצע בעברית (כשיש) ולצדו שם המאגר ב-GitHub; בלי שם עברי — שם המאגר לבדו.
 * @param {{ repo: string, names?: Record<string, string> }} props  names — repo → שם בעברית (מהקטלוג)
 */
export default function RepoName({ repo, names }) {
  const he = names?.[repo]
  return he ? (
    <span>{he} <span className="text-on-surface-variant">(<Ltr className="font-mono">{repo}</Ltr>)</span></span>
  ) : <Ltr className="font-mono">{repo}</Ltr>
}
