import React, { useEffect, useMemo, useState } from "react";
import { Controls, MarkerType, ReactFlow, type Edge, type Node, type OnNodesChange } from "@xyflow/react";
import { Component } from "obsidian";
import { t } from "i18next";
import type TaskBoard from "../../../../main.js";
import type { taskItem } from "../../../interfaces/TaskItem.js";
import { getAllUIVisibleTaskProperties, viewTypeNames } from "../../../interfaces/Enums.js";
import TaskCardParent from "../../components/task_card/TaskCardParent.js";
import { showDependencyEdgeMenu } from "./DependencyEdgeMenu.js";
import { taskMapNodeTypes } from "./ResizableNodeSelected.js";

type DependencyTask = {
	id: string;
	task?: taskItem;
	remove: () => void | Promise<void>;
};

type NodeInteraction = Partial<Pick<Node, "position" | "measured" | "selected" | "dragging" | "resizing" | "width" | "height">>;

const centerId = "current";
const cardWidth = 250;
const columnSpacing = cardWidth + 60;
const rowSpacing = 200;

export function TaskDependencyMap({ plugin, currentTask, blockedBy, blocking }: {
	plugin: TaskBoard;
	currentTask: taskItem;
	blockedBy: DependencyTask[];
	blocking: DependencyTask[];
}) {
	const [interactions, setInteractions] = useState<ReadonlyMap<string, NodeInteraction>>(() => new Map());
	const [parentComponent] = useState(() => new Component());
	useEffect(() => {
		parentComponent.load();
		return () => parentComponent.unload();
	}, [parentComponent]);

	const { taskProperties } = plugin.settings.data;
	const propertiesVisibleInUI = useMemo(() => getAllUIVisibleTaskProperties(taskProperties), [taskProperties]);
	const node = (id: string, task: taskItem | undefined, position: Node["position"], reference?: string): Node => ({
		id,
		type: "ResizableNodeSelected",
		width: cardWidth,
		position,
		...interactions.get(id),
		data: {
			plugin,
			horizontal: true,
			label: task
				? <TaskCardParent plugin={plugin} task={task} parentComponent={parentComponent}
					dataAttributeIndex={0} activeViewType={viewTypeNames.map} activeViewIndex={0}
					activeBoardID="" propertiesVisibleInUI={propertiesVisibleInUI} />
				: <div className="tb-dependency-missing" aria-label={reference}>{t("dependency-task-not-found")}: {reference}</div>,
		},
	});
	const nodes = [node(centerId, currentTask, { x: 0, y: 0 })];
	const edges: Edge<{ remove: DependencyTask["remove"] }>[] = [];
	const addColumn = (tasks: DependencyTask[], isBlockedBy: boolean) => {
		tasks.forEach(({ id, task, remove }, index) => {
			const nodeId = `${isBlockedBy ? "blocked-by" : "blocking"}:${id}`;
			nodes.push(node(nodeId, task, {
				x: isBlockedBy ? -columnSpacing : columnSpacing,
				y: (index - (tasks.length - 1) / 2) * rowSpacing,
			}, id));
			edges.push({
				id: nodeId,
				source: isBlockedBy ? nodeId : centerId,
				target: isBlockedBy ? centerId : nodeId,
				type: plugin.settings.data.mapView.edgeType,
				markerEnd: { type: MarkerType.ArrowClosed },
				data: { remove },
			});
		});
	};
	addColumn(blockedBy, true);
	addColumn(blocking, false);

	const onNodesChange: OnNodesChange = (changes) => {
		setInteractions(previous => {
			const next = new Map(previous);
			for (const change of changes) {
				if (change.type !== "position" && change.type !== "dimensions" && change.type !== "select") continue;
				const state = { ...next.get(change.id) };
				if (change.type === "dimensions") {
					// Controlled nodes must retain measured dimensions when React Flow adopts them again.
					if (change.dimensions) {
						state.measured = change.dimensions;
						if (change.setAttributes === true || change.setAttributes === "width") state.width = change.dimensions.width;
						if (change.setAttributes === true || change.setAttributes === "height") state.height = change.dimensions.height;
					}
					if (change.resizing !== undefined) state.resizing = change.resizing;
				} else if (change.type === "position") {
					if (change.position) state.position = change.position;
					if (change.dragging !== undefined) state.dragging = change.dragging;
				} else {
					state.selected = change.selected;
				}
				next.set(change.id, state);
			}
			return next;
		});
	};

	return (
		<div className="tb-dependency-map">
			<ReactFlow nodes={nodes} edges={edges} nodeTypes={taskMapNodeTypes} fitView fitViewOptions={{ maxZoom: 1 }}
				onNodesChange={onNodesChange} onEdgeClick={(event, edge) => {
					if (edge.data) showDependencyEdgeMenu(event, edge.data.remove);
				}}
				minZoom={0.15} nodesConnectable={false} deleteKeyCode={null}
				zoomOnScroll={false} preventScrolling={false} proOptions={{ hideAttribution: true }}>
				<Controls showInteractive={false} />
			</ReactFlow>
		</div>
	);
}
