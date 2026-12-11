import React from "react";
import { Controls, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { ArrowDown, ArrowUp, Trash2 } from "lucide-react";
import { t } from "i18next";

export type DependencyCard = {
	id: string;
	title: string;
	reference?: string;
	open?: () => void;
	remove?: () => void;
	moveUp?: () => void;
	moveDown?: () => void;
};

type DependencyNode = Node<DependencyCard & { side: "left" | "center" | "right" }, "dependency">;

function DependencyNodeCard({ data }: NodeProps<DependencyNode>) {
	return (
		<div className="tb-dependency-node" data-side={data.side}>
			{data.side !== "left" && <Handle type="target" position={Position.Left} />}
			{data.open
				? <button type="button" className="tb-dependency-node-title nodrag nopan" onClick={data.open} title={data.title}>{data.title}</button>
				: <strong className="tb-dependency-node-title" title={data.reference || data.title}>{data.title}</strong>}
			{data.remove && (
				<div className="tb-dependency-node-actions nodrag nopan">
					{data.moveUp && <button type="button" aria-label={t("move-task-up")} onClick={data.moveUp}><ArrowUp size={14} /></button>}
					{data.moveDown && <button type="button" aria-label={t("move-task-down")} onClick={data.moveDown}><ArrowDown size={14} /></button>}
					<button type="button" aria-label={t(data.side === "left" ? "remove-blocked-by-task" : "remove-blocking-task")} onClick={data.remove}><Trash2 size={14} /></button>
				</div>
			)}
			{data.side !== "right" && <Handle type="source" position={Position.Right} />}
		</div>
	);
}

const nodeTypes = { dependency: DependencyNodeCard };
const centerId = "current";

export function TaskDependencyMap({ currentTitle, blockedBy, blocking, edgeType }: {
	currentTitle: string;
	blockedBy: DependencyCard[];
	blocking: DependencyCard[];
	edgeType: string;
}) {
	const column = (cards: DependencyCard[], side: "left" | "right"): DependencyNode[] =>
		cards.map((card, index) => ({
			id: `${side}:${card.id}`,
			type: "dependency",
			data: { ...card, side },
			position: { x: side === "left" ? -236 : 236, y: (index - (cards.length - 1) / 2) * 92 },
		}));
	const left = column(blockedBy, "left");
	const right = column(blocking, "right");
	const nodes: DependencyNode[] = [
		...left,
		{ id: centerId, type: "dependency", data: { id: centerId, title: currentTitle, side: "center" }, position: { x: 0, y: 0 } },
		...right,
	];
	const edge = (source: string, target: string): Edge => ({
		id: JSON.stringify([source, target]), source, target, type: edgeType,
		markerEnd: { type: MarkerType.ArrowClosed },
	});
	const edges = [...left.map(node => edge(node.id, centerId)), ...right.map(node => edge(centerId, node.id))];

	return (
		<div className="tb-dependency-map">
			<ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1 }}
				minZoom={0.35} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}
				zoomOnScroll={false} preventScrolling={false} proOptions={{ hideAttribution: true }}>
				<Controls showInteractive={false} />
			</ReactFlow>
		</div>
	);
}
