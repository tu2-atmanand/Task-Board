import React from "react";

export type TableProgressValue = { total: number; completed: number };

export function TableProgress({ total, completed, width }: TableProgressValue & { width: number }) {
	if (!total) return <span className="taskBoardTablePlaceholder">—</span>;
	const label = `${completed} of ${total} complete`;
	const segments = Array.from({ length: total }, (_, index) => index);
	const ring = total * 9 - 3 > width - 20;
	return <span className="taskBoardTableProgress" role="progressbar" aria-label={label}
		aria-valuemin={0} aria-valuemax={total} aria-valuenow={completed} title={label}>
		{ring ? <svg viewBox="0 0 24 24" width={24} height={24} aria-hidden="true">
			<circle cx={12} cy={12} r={9} pathLength={total} strokeDasharray={total > 1 ? ".78 .22" : undefined} />
			{completed > 0 && <g className="is-complete">
				{segments.slice(0, completed).map((index) =>
					<circle key={index} cx={12} cy={12} r={9} pathLength={total}
						strokeDasharray={total > 1 ? `.78 ${total - .78}` : undefined}
						strokeDashoffset={-index} />)}
			</g>}
		</svg> : <span className="taskBoardTableProgressTrack" aria-hidden="true">
			{segments.map((index) => <span key={index} className={index < completed ? "is-complete" : undefined} />)}
		</span>}
	</span>;
}
