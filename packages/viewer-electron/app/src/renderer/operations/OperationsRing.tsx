import { useViewer } from '@/renderer/state/store';
import { jobFraction } from './OperationsPanel';
import './operations-ring.css';

const radius = 13;
const around = 2 * Math.PI * radius;

/** How far the copies and moves under way are, as a ring around the title bar's button. */
export function OperationsRing() {
  const fraction = useViewer((state) => {
    const running = state.jobs.filter((job) => job.status === 'running' || job.status === 'queued');
    if (!running.length) return undefined;
    const sum = running.reduce((total, job) => total + jobFraction(job), 0);
    // to a hundredth: a render for a change nobody can see is wasted
    return Math.round((sum / running.length) * 100) / 100;
  });
  if (fraction === undefined) return null;
  return (
    <svg className="operations-ring" viewBox="0 0 30 30" aria-hidden="true">
      <circle cx="15" cy="15" r={radius} />
      <circle
        className="operations-ring-done"
        cx="15"
        cy="15"
        r={radius}
        strokeDasharray={around}
        strokeDashoffset={around * (1 - fraction)}
      />
    </svg>
  );
}
