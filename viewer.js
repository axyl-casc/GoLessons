import { aletheia, appendReferences, button, element } from "./components.js";
import { playPuzzles } from "./puzzle-player.js";

(() => {
	let disposePuzzle;
	const state = {
		entries: [],
		buttons: new Map(),
		selectedId: null,
		currentLesson: null,
		loading: false,
		requestToken: 0,
		guide: null,
	};

	const dom = {};

	function cacheDom() {
		dom.lessonList = document.getElementById("lesson-list");
		dom.lessonSearch = document.getElementById("lesson-search");
		dom.lessonCount = document.getElementById("lesson-count");
		dom.breadcrumb = document.getElementById("viewer-breadcrumb");
		dom.title = document.getElementById("viewer-title");
		dom.rank = document.getElementById("viewer-rank");
		dom.puzzleCount = document.getElementById("viewer-puzzle-count");
		dom.notice = document.getElementById("viewer-notice");
		dom.prevLesson = document.getElementById("prev-lesson");
		dom.nextLesson = document.getElementById("next-lesson");
		dom.learnboard = document.getElementById("learnboard");
		dom.learninfo = document.getElementById("learninfo");
		dom.learncomments = document.getElementById("learncomments");
		dom.stage = document.querySelector(".viewer-stage");
		dom.related = document.getElementById("viewer-related");
		dom.relatedList = document.getElementById("viewer-related-list");
	}

	function groupLabel(entry) {
		const file = typeof entry?.file === "string" ? entry.file : "";
		return file.split("/")[0] || "Shape Up!";
	}

	function entryPuzzleCount(entry) {
		if (Number.isFinite(entry?.puzzles)) return entry.puzzles;
		if (Number.isFinite(entry?.problems)) return entry.problems;
		return 0;
	}

	function completionKey(id) {
		return "lesson-complete-shape-up-viewer-" + id;
	}

	function lessonCompleted(id) {
		try {
			return window.localStorage.getItem(completionKey(id)) === "true";
		} catch {
			return false;
		}
	}

	function setLessonCompleted(id, completed) {
		const lessonButton = state.buttons.get(id);
		if (!lessonButton) return;
		lessonButton.classList.toggle("is-complete", completed);
		let badge = lessonButton.querySelector(".viewer-done");
		if (completed && !badge) {
			badge = document.createElement("span");
			badge.className = "viewer-done";
			badge.textContent = "✓ complete";
			lessonButton.querySelector(".viewer-lesson__meta")?.append(badge);
		} else if (!completed) {
			badge?.remove();
		}
	}

	function puzzleLabel(entry, count = entryPuzzleCount(entry)) {
		const noun = entry?.problemSet ? "problem" : "checkpoint puzzle";
		return `${count} ${noun}${count === 1 ? "" : "s"}`;
	}

	function findEntry(id) {
		return state.entries.find((entry) => entry.id === id) || null;
	}

	function entryIndex(id) {
		return state.entries.findIndex((entry) => entry.id === id);
	}

	async function fetchJson(path) {
		const url = new URL(path, window.location.href);
		const response = await fetch(url, { cache: "no-store" });
		if (!response.ok) {
			throw new Error(`${path} returned ${response.status}`);
		}
		return response.json();
	}

	function setNotice(message, kind = "info") {
		if (!dom.notice) return;
		dom.notice.replaceChildren();
		if (!message) {
			dom.notice.hidden = true;
			dom.notice.removeAttribute("data-kind");
			return;
		}
		dom.notice.hidden = false;
		dom.notice.dataset.kind = kind;

		if (message instanceof Node) {
			dom.notice.append(message);
			return;
		}
		dom.notice.textContent = String(message);
	}

	function showFatal(message, detail = "") {
		state.loading = false;
		dom.stage?.setAttribute("aria-busy", "false");
		dom.title.textContent = "Viewer unavailable";
		dom.breadcrumb.textContent = "Shape Up! lesson viewer";
		dom.rank.hidden = true;
		dom.puzzleCount.hidden = true;
		dom.prevLesson.disabled = true;
		dom.nextLesson.disabled = true;

		if (dom.lessonList) {
			const paragraph = document.createElement("p");
			paragraph.className = "viewer-empty";
			paragraph.textContent =
				"Could not load the lesson index. Check that the static site is reachable.";
			dom.lessonList.replaceChildren(paragraph);
		}

		if (dom.learnboard) {
			const paragraph = document.createElement("p");
			paragraph.className = "viewer-empty";
			paragraph.textContent = message;
			dom.learnboard.replaceChildren(paragraph);
		}
		if (dom.learninfo) dom.learninfo.replaceChildren();
		if (dom.learncomments) {
			dom.learncomments.replaceChildren();
			dom.learncomments.classList.add("hidden");
		}
		dom.related.hidden = true;

		const notice = document.createElement("p");
		notice.textContent = message;
		if (detail) {
			const detailLine = document.createElement("span");
			detailLine.className = "viewer-notice__detail";
			detailLine.textContent = ` ${detail}`;
			notice.append(detailLine);
		}
		if (window.location.protocol === "file:") {
			const hint = document.createElement("p");
			hint.textContent =
				"Serve the docs folder over HTTP and open the site in your browser.";
			notice.append(hint);
		}
		setNotice(notice, "error");
	}

	function destroyOldBoard() {
		disposePuzzle?.();
		disposePuzzle = undefined;
		if (!dom.learnboard) return;
		for (const container of dom.learnboard.querySelectorAll(
			".besogo-container",
		)) {
			try {
				container.besogoDestroy?.();
			} catch (error) {
				console.warn("Unable to destroy previous BesoGo viewer", error);
			}
		}
		dom.learnboard.replaceChildren();
		dom.learninfo.replaceChildren();
		dom.learncomments.replaceChildren();
		dom.learncomments.classList.add("hidden");
	}

	// ---------------------------------------------------------------------
	// Automatic focus on the part of the board that the current position uses.
	// ---------------------------------------------------------------------

	let besogoAttachTimer = null;

	function boundsFromPoints(points) {
		const bounds = {
			minX: Number.POSITIVE_INFINITY,
			maxX: Number.NEGATIVE_INFINITY,
			minY: Number.POSITIVE_INFINITY,
			maxY: Number.NEGATIVE_INFINITY,
		};
		for (const point of points) {
			bounds.minX = Math.min(bounds.minX, point.x);
			bounds.maxX = Math.max(bounds.maxX, point.x);
			bounds.minY = Math.min(bounds.minY, point.y);
			bounds.maxY = Math.max(bounds.maxY, point.y);
		}
		return bounds;
	}

	function expandBounds(bounds, minSpan, size, minimum = 1) {
		while (bounds.maxX - bounds.minX + 1 < minSpan) {
			const leftSpace = bounds.minX - minimum;
			const rightSpace = size.x - bounds.maxX;
			if (leftSpace >= rightSpace && leftSpace > 0) bounds.minX -= 1;
			else if (rightSpace > 0) bounds.maxX += 1;
			else if (leftSpace > 0) bounds.minX -= 1;
			else break;
		}
		while (bounds.maxY - bounds.minY + 1 < minSpan) {
			const topSpace = bounds.minY - minimum;
			const bottomSpace = size.y - bounds.maxY;
			if (topSpace >= bottomSpace && topSpace > 0) bounds.minY -= 1;
			else if (bottomSpace > 0) bounds.maxY += 1;
			else if (topSpace > 0) bounds.minY -= 1;
			else break;
		}
		return bounds;
	}

	function resetBesogoZoom(container, svg) {
		const full = container.dataset.shapeUpFullViewBox;
		if (full) svg.setAttribute("viewBox", full);
	}

	function applyBesogoZoom(container, svg, editor) {
		if (!editor) return;
		const node = editor.getCurrent?.();
		const size = node?.getSize?.();
		if (!size?.x || !size?.y) return resetBesogoZoom(container, svg);

		const full = (container.dataset.shapeUpFullViewBox || "")
			.trim()
			.split(/\s+/)
			.map(Number);
		if (full.length !== 4 || !full.every(Number.isFinite) || full[2] <= 0) {
			return;
		}
		const [fullX, fullY, fullWidth, fullHeight] = full;

		const points = [];
		for (let x = 1; x <= size.x; x += 1) {
			for (let y = 1; y <= size.y; y += 1) {
				if (node.getStone?.(x, y) || node.getMarkup?.(x, y)) {
					points.push({ x, y });
				}
			}
		}
		const move = node.move;
		if (
			move &&
			Number.isInteger(move.x) &&
			Number.isInteger(move.y) &&
			move.x >= 1 &&
			move.y >= 1
		) {
			points.push({ x: move.x, y: move.y });
		}
		if (!points.length) return resetBesogoZoom(container, svg);

		let bounds = boundsFromPoints(points);
		let spanX = bounds.maxX - bounds.minX + 1;
		let spanY = bounds.maxY - bounds.minY + 1;

		// A distant context stone should not prevent a local fight from being
		// readable.  If the diagram is spread out but still fairly sparse,
		// follow the last move and its immediate neighbourhood.
		if ((spanX > 13 || spanY > 13) && points.length <= 30 && move) {
			const local = points.filter(
				(point) =>
					Math.abs(point.x - move.x) <= 6 && Math.abs(point.y - move.y) <= 6,
			);
			if (local.length >= 2) {
				bounds = boundsFromPoints(local);
				spanX = bounds.maxX - bounds.minX + 1;
				spanY = bounds.maxY - bounds.minY + 1;
			}
		}

		bounds = expandBounds(bounds, 7, size, 1);
		spanX = bounds.maxX - bounds.minX + 1;
		spanY = bounds.maxY - bounds.minY + 1;
		const pad = Math.max(1, Math.round(Math.max(spanX, spanY) * 0.1));
		const left = Math.max(1, bounds.minX - pad);
		const right = Math.min(size.x, bounds.maxX + pad);
		const top = Math.max(1, bounds.minY - pad);
		const bottom = Math.min(size.y, bounds.maxY + pad);

		const cell = 88;
		const marginX = Math.max(0, (fullWidth - size.x * cell) / 2);
		const marginY = Math.max(0, (fullHeight - size.y * cell) / 2);
		const position = (coordinate, margin) =>
			margin + cell / 2 + (coordinate - 1) * cell;
		const extra = cell * 0.9;
		let x0 = position(left, marginX) - cell / 2 - extra;
		let x1 = position(right, marginX) + cell / 2 + extra;
		let y0 = position(top, marginY) - cell / 2 - extra;
		let y1 = position(bottom, marginY) + cell / 2 + extra;
		x0 = Math.max(0, x0);
		y0 = Math.max(0, y0);
		x1 = Math.min(fullWidth, x1);
		y1 = Math.min(fullHeight, y1);
		const side = Math.max(x1 - x0, y1 - y0);
		if (!Number.isFinite(side) || side <= 0) {
			return resetBesogoZoom(container, svg);
		}
		if (side >= Math.min(fullWidth, fullHeight) * 0.96) {
			return resetBesogoZoom(container, svg);
		}

		const centerX = (x0 + x1) / 2;
		const centerY = (y0 + y1) / 2;
		let viewX = centerX - side / 2;
		let viewY = centerY - side / 2;
		viewX = Math.max(0, Math.min(fullWidth - side, viewX));
		viewY = Math.max(0, Math.min(fullHeight - side, viewY));
		svg.setAttribute(
			"viewBox",
			[viewX, viewY, side, side].map((value) => value.toFixed(2)).join(" "),
		);
	}

	function attachBesogoZoom() {
		if (!dom.learnboard) return;
		for (const container of dom.learnboard.querySelectorAll(
			".besogo-container",
		)) {
			if (container.dataset.shapeUpZoomAttached === "1") continue;
			const editor = container.besogoEditor;
			const svg = container.querySelector("svg");
			if (!editor || !svg?.getAttribute("viewBox")) continue;

			container.dataset.shapeUpZoomAttached = "1";
			container.dataset.shapeUpFullViewBox = svg.getAttribute("viewBox") || "";
			const apply = () => applyBesogoZoom(container, svg, editor);
			apply();
			if (typeof editor.addListener === "function") {
				editor.addListener((message = {}) => {
					if (message.navChange || message.treeChange) apply();
				});
			}
		}
	}

	function scheduleBesogoZoomAttach() {
		if (besogoAttachTimer) window.clearTimeout(besogoAttachTimer);
		besogoAttachTimer = window.setTimeout(() => {
			besogoAttachTimer = null;
			attachBesogoZoom();
		}, 20);
	}

	function applyWgoZoom(board, playablePoints) {
		if (!board?.element?.isConnected) return;
		const size = board.size;
		if (!Number.isInteger(size) || size < 3 || !Array.isArray(board.obj_arr)) {
			return;
		}
		const points = [];
		for (let x = 0; x < size; x += 1) {
			for (let y = 0; y < size; y += 1) {
				const objects = board.obj_arr[x]?.[y];
				if (!Array.isArray(objects)) continue;
				for (const object of objects) {
					if (
						object &&
						!object._isMovePreview &&
						Number.isFinite(object.x) &&
						Number.isFinite(object.y)
					) {
						points.push({ x: object.x, y: object.y, type: object.type });
					}
				}
			}
		}
		if (!points.length && !playablePoints.length) {
			board.setSection({ top: 0, right: 0, bottom: 0, left: 0 });
			return;
		}

		let bounds = boundsFromPoints([...points, ...playablePoints]);
		let spanX = bounds.maxX - bounds.minX + 1;
		let spanY = bounds.maxY - bounds.minY + 1;
		if ((spanX > 13 || spanY > 13) && points.length <= 40) {
			const labels = points.filter((point) => point.type === "LB");
			if (labels.length) {
				const labelBounds = boundsFromPoints(labels);
				const centerX = (labelBounds.minX + labelBounds.maxX) / 2;
				const centerY = (labelBounds.minY + labelBounds.maxY) / 2;
				const local = points.filter(
					(point) =>
						Math.abs(point.x - centerX) <= 6 &&
						Math.abs(point.y - centerY) <= 6,
				);
				if (local.length >= 2) {
					bounds = boundsFromPoints([...local, ...playablePoints]);
					spanX = bounds.maxX - bounds.minX + 1;
					spanY = bounds.maxY - bounds.minY + 1;
				}
			}
		}

		bounds = expandBounds(bounds, 7, { x: size - 1, y: size - 1 }, 0);
		spanX = bounds.maxX - bounds.minX + 1;
		spanY = bounds.maxY - bounds.minY + 1;
		// Two lines of padding keeps every answer point within the initial
		// puzzle view; moves across a wider gap remain reachable.
		const pad = Math.max(2, Math.round(Math.max(spanX, spanY) * 0.1));
		const left = Math.max(0, bounds.minX - pad);
		const right = Math.max(0, size - 1 - (bounds.maxX + pad));
		const top = Math.max(0, bounds.minY - pad);
		const bottom = Math.max(0, size - 1 - (bounds.maxY + pad));
		const section = { top, right, bottom, left };
		const current = board.getSection?.();
		if (
			current &&
			current.top === top &&
			current.right === right &&
			current.bottom === bottom &&
			current.left === left
		) {
			return;
		}
		board.setSection(section);
	}

	function installAutoZoom() {
		if (!dom.learnboard || dom.learnboard.__shapeUpZoomObserver) return;
		const observer = new MutationObserver(scheduleBesogoZoomAttach);
		observer.observe(dom.learnboard, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["class"],
		});
		dom.learnboard.__shapeUpZoomObserver = observer;
		scheduleBesogoZoomAttach();
	}

	function markSelected(id) {
		for (const [lessonId, button] of state.buttons) {
			const active = lessonId === id;
			button.classList.toggle("is-active", active);
			if (active) {
				button.setAttribute("aria-current", "page");
				button.closest("details")?.setAttribute("open", "");
				button.scrollIntoView({ block: "nearest" });
			} else {
				button.removeAttribute("aria-current");
			}
		}
	}

	function updateHeader(entry, lesson = null) {
		const count = lesson
			? Math.max(0, (lesson.sections?.length || 1) - 1)
			: entryPuzzleCount(entry);
		dom.breadcrumb.textContent = groupLabel(entry);
		dom.title.textContent = lesson?.title || entry.title;
		dom.rank.textContent = lesson?.rank || entry.rank || "";
		dom.rank.hidden = !dom.rank.textContent;
		dom.puzzleCount.textContent = puzzleLabel(entry, count);
		dom.puzzleCount.hidden = false;

		const index = entryIndex(entry.id);
		dom.prevLesson.disabled = index <= 0;
		dom.nextLesson.disabled = index < 0 || index >= state.entries.length - 1;
	}

	function updateDocumentTitle(lesson) {
		document.title = lesson
			? `${lesson.title} · Shape Up! Viewer`
			: "Shape Up! Lesson Viewer";
	}

	function updateHistory(id, mode) {
		if (mode === "none") return;
		const url = new URL(window.location.href);
		url.searchParams.set("lesson", id);
		const method = mode === "replace" ? "replaceState" : "pushState";
		window.history[method]({ lesson: id }, "", url);
	}

	function rememberLesson(id) {
		try {
			window.localStorage.setItem("shape-up-viewer:last-lesson", id);
		} catch {
			// Storage can be unavailable in privacy modes; the viewer still works.
		}
	}

	function renderLessonList() {
		dom.lessonList.replaceChildren();
		state.buttons.clear();

		if (!state.entries.length) {
			const empty = document.createElement("p");
			empty.className = "viewer-empty";
			empty.textContent = "No Shape Up! lessons were found.";
			dom.lessonList.append(empty);
			return;
		}

		const groups = new Map();
		for (const entry of state.entries) {
			const label = groupLabel(entry);
			if (!groups.has(label)) groups.set(label, []);
			groups.get(label).push(entry);
		}

		let groupIndex = 0;
		for (const [label, entries] of groups) {
			const details = document.createElement("details");
			details.className = "viewer-group";
			details.open = groupIndex === 0;

			const summary = document.createElement("summary");
			const summaryLabel = document.createElement("span");
			summaryLabel.textContent = label;
			const summaryCount = document.createElement("span");
			summaryCount.className = "viewer-group__count";
			summaryCount.textContent = String(entries.length);
			summary.append(summaryLabel, summaryCount);

			const list = document.createElement("div");
			list.className = "viewer-group__lessons";

			for (const entry of entries) {
				const button = document.createElement("button");
				button.type = "button";
				button.className = "viewer-lesson";
				button.dataset.lessonId = entry.id;
				button.dataset.search = [
					entry.title,
					label,
					entry.rank,
					entry.section,
					entry.problemSet ? "problem set" : "",
				]
					.filter(Boolean)
					.join(" ")
					.toLowerCase();

				const title = document.createElement("span");
				title.className = "viewer-lesson__title";
				title.textContent = entry.title;

				const meta = document.createElement("span");
				meta.className = "viewer-lesson__meta";
				if (entry.rank) {
					const rank = document.createElement("span");
					rank.className = "viewer-rank";
					rank.textContent = entry.rank;
					meta.append(rank);
				}
				const count = document.createElement("span");
				count.textContent = puzzleLabel(entry);
				meta.append(count);

				button.append(title, meta);
				list.append(button);
				state.buttons.set(entry.id, button);
				setLessonCompleted(entry.id, lessonCompleted(entry.id));
			}

			details.append(summary, list);
			dom.lessonList.append(details);
			groupIndex += 1;
		}

		const empty = document.createElement("p");
		empty.className = "viewer-empty";
		empty.id = "lesson-search-empty";
		empty.hidden = true;
		empty.textContent = "No lessons match that search.";
		dom.lessonList.append(empty);

		dom.lessonCount.textContent = `${state.entries.length} lessons · ${groups.size} chapters`;
	}

	function filterLessons(query) {
		const normalized = query.trim().toLowerCase();
		const buttons = dom.lessonList.querySelectorAll(".viewer-lesson");
		let visible = 0;

		for (const button of buttons) {
			const matches =
				!normalized || (button.dataset.search || "").includes(normalized);
			button.hidden = !matches;
			if (matches) visible += 1;
		}

		for (const group of dom.lessonList.querySelectorAll(".viewer-group")) {
			const groupVisible = group.querySelector(".viewer-lesson:not([hidden])");
			group.hidden = !groupVisible;
			if (normalized && groupVisible) group.setAttribute("open", "");
		}

		const empty = document.getElementById("lesson-search-empty");
		if (empty) empty.hidden = visible > 0;
	}

	function renderRelated(lesson) {
		dom.relatedList.replaceChildren();
		const references = Array.isArray(lesson?.crossReferences)
			? lesson.crossReferences
			: [];
		const seen = new Set();
		let count = 0;

		for (const reference of references) {
			const match = /lesson-(\d+)/.exec(reference?.toLesson || "");
			const targetId = match?.[0];
			if (!targetId || targetId === lesson.id) continue;
			const target = findEntry(targetId);
			if (!target) continue;
			const key = `${targetId}:${reference.label}:${reference.toSection}`;
			if (seen.has(key)) continue;
			seen.add(key);

			const button = document.createElement("button");
			button.type = "button";
			button.textContent = reference.label || target.title;
			button.title = [target.title, reference.context]
				.filter(Boolean)
				.join("\n\n");
			button.addEventListener("click", () => {
				void selectLesson(targetId);
			});
			dom.relatedList.append(button);
			count += 1;
		}

		dom.related.hidden = count === 0;
	}

	function lessonGuide(lesson) {
		const guide = lesson?.source?.guide;
		if (!guide || !Array.isArray(guide.groups) || !guide.groups.length) {
			return null;
		}
		return guide;
	}

	function guidePositionLabel(index, total) {
		if (total === 3) return ["Left", "Centre", "Right"][index] || "";
		if (total === 2) return ["Left", "Right"][index] || "";
		if (total > 1) return `Figure ${index + 1}`;
		return "";
	}

	function guideCommentText(group) {
		const text = String(group?.text || "").trim();
		if (text) return text;
		const captions = (group?.figures || [])
			.map((figure) => String(figure?.caption || "").trim())
			.filter(Boolean);
		return captions.join("\n\n");
	}

	function guideCardLabel(figure, index, total) {
		const position = guidePositionLabel(index, total);
		const caption = String(figure?.caption || "").trim();
		return [position, caption].filter(Boolean).join(" · ");
	}

	function destroyGuideBoards() {
		if (!state.guide) return;
		// BesoGo adds its container class to the .guide-board host itself.
		for (const container of dom.learnboard.querySelectorAll(
			".guide-board.besogo-container",
		)) {
			try {
				container.besogoDestroy?.();
			} catch (error) {
				console.warn("Unable to destroy guide board", error);
			}
		}
	}

	function addGuideBoardControls(card, editor, steps) {
		if (!editor || !steps) return;
		const controls = document.createElement("div");
		controls.className = "guide-board-controls";

		const makeButton = (label, title, action) => {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = label;
			button.title = title;
			button.setAttribute("aria-label", title);
			button.addEventListener("click", action);
			controls.append(button);
			return button;
		};

		const startButton = makeButton("↺", "Start of sequence", () => {
			editor.prevNode(-1);
		});
		const prevButton = makeButton("←", "Previous move", () => {
			editor.prevNode(1);
		});
		const nextButton = makeButton("→", "Next move", () => {
			editor.nextNode(1);
		});

		const update = () => {
			const current = editor.getCurrent?.();
			const atStart = !current?.parent;
			const atEnd =
				!current ||
				!Array.isArray(current.children) ||
				current.children.length === 0;
			startButton.disabled = atStart;
			prevButton.disabled = atStart;
			nextButton.disabled = atEnd;
		};
		if (typeof editor.addListener === "function") {
			editor.addListener((message = {}) => {
				if (message.navChange || message.treeChange) update();
			});
		}
		update();
		card.append(controls);
	}

	function createGuideBoard(host, figure, index, total) {
		const card = document.createElement("figure");
		card.className = "guide-board-card";

		const label = document.createElement("figcaption");
		label.className = "guide-board-label";
		label.textContent =
			guideCardLabel(figure, index, total) || `Figure ${index + 1}`;
		card.append(label);

		const board = document.createElement("div");
		board.className = "guide-board";
		card.append(board);
		// Attach before BesoGo measures its parent width.
		host.append(card);

		try {
			window.besogo.create(board, {
				sgf: figure.sgf,
				panels: "",
				coord: "none",
				tool: "navOnly",
				orient: "portrait",
				resize: "auto",
				maxwidth: 420,
				nowheel: true,
				nokeys: true,
				shadows: "off",
			});
			const editor = board.besogoEditor;
			const steps = Number(figure.steps ?? figure.moves ?? 0);
			if (editor && steps > 0) {
				editor.nextNode(-1);
			}
			addGuideBoardControls(card, editor, steps);
		} catch (error) {
			console.error("Unable to create figure board", error);
			const failure = document.createElement("p");
			failure.className = "viewer-empty";
			failure.textContent = "Unable to display this figure.";
			board.append(failure);
		}

		return card;
	}

	function renderGuideComment(host, group) {
		host.replaceChildren();
		const text = guideCommentText(group);
		if (!text) return;
		const panel = document.createElement("div");
		panel.className = "guide-comment lesson-comments-panel";
		panel.append(aletheia());
		const body = document.createElement("div");
		body.className = "lesson-comments-panel__body guide-comment__body";
		body.textContent = text;
		panel.append(body);
		host.append(panel);
	}

	function renderGuideGroup(index) {
		if (!state.guide) return;
		const { guide, lesson } = state.guide;
		const group = guide.groups[index];
		if (!group) return;

		destroyGuideBoards();
		state.guide.index = index;

		const heading = state.guide.heading;
		heading.textContent = String(group.heading || "").trim();
		heading.hidden = !heading.textContent;

		const boards = state.guide.boardsHost;
		boards.replaceChildren();
		boards.dataset.count = String((group.figures || []).length);
		for (const [figureIndex, figure] of (group.figures || []).entries()) {
			createGuideBoard(boards, figure, figureIndex, group.figures.length);
		}

		renderGuideComment(state.guide.commentHost, group);
		state.guide.progress.textContent = `Figure group ${index + 1} of ${
			guide.groups.length
		}`;

		const atStart = index === 0;
		const atEnd = index === guide.groups.length - 1;
		state.guide.prev.disabled = atStart;
		state.guide.next.disabled = atEnd;
		state.guide.start.hidden = !atEnd;
		state.guide.start.textContent = "Start puzzles";

		state.guide.lessonTitle.textContent = lesson.title;
		scheduleBesogoZoomAttach();
	}

	function renderGuide(lesson, entry) {
		const guide = lessonGuide(lesson);
		if (!guide) return false;

		destroyOldBoard();
		state.guide = {
			lesson,
			entry,
			guide,
			index: 0,
		};

		const shell = document.createElement("div");
		shell.className = "guide-shell";

		if (String(guide.intro || "").trim()) {
			const intro = document.createElement("div");
			intro.className = "guide-intro";
			intro.textContent = String(guide.intro).trim();
			shell.append(intro);
		}

		const groupSection = document.createElement("section");
		groupSection.className = "guide-group";
		const heading = document.createElement("h3");
		heading.className = "guide-group__heading";
		const boardsHost = document.createElement("div");
		boardsHost.className = "guide-boards";
		const commentHost = document.createElement("div");
		commentHost.className = "guide-comment-host";
		groupSection.append(heading, boardsHost, commentHost);
		shell.append(groupSection);
		dom.learnboard.replaceChildren(shell);

		dom.learninfo.replaceChildren();
		const info = document.createElement("div");
		info.className = "guide-info";
		const lessonTitle = document.createElement("p");
		lessonTitle.className = "guide-info__title";
		const progress = document.createElement("p");
		progress.className = "guide-progress";
		const nav = document.createElement("div");
		nav.className = "guide-nav";
		const prev = document.createElement("button");
		prev.type = "button";
		prev.textContent = "← Previous figures";
		const next = document.createElement("button");
		next.type = "button";
		next.textContent = "Next figures →";
		nav.append(prev, next);
		const start = document.createElement("button");
		start.type = "button";
		start.className = "guide-start";
		start.hidden = true;
		start.textContent = "Start puzzles";
		info.append(lessonTitle, progress, nav, start);
		dom.learninfo.append(info);

		state.guide.lessonTitle = lessonTitle;
		state.guide.progress = progress;
		state.guide.prev = prev;
		state.guide.next = next;
		state.guide.start = start;
		state.guide.heading = heading;
		state.guide.boardsHost = boardsHost;
		state.guide.commentHost = commentHost;

		prev.addEventListener("click", () => {
			if (state.guide?.index > 0) renderGuideGroup(state.guide.index - 1);
		});
		next.addEventListener("click", () => {
			if (
				state.guide &&
				state.guide.index < state.guide.guide.groups.length - 1
			) {
				renderGuideGroup(state.guide.index + 1);
			}
		});
		start.addEventListener("click", () => {
			void beginPuzzles();
		});

		void appendReferences(info, lesson.conceptReferences);

		renderGuideGroup(0);
		return true;
	}

	function beginPuzzles() {
		if (!state.guide || state.loading) return;
		const { lesson, entry } = state.guide;
		try {
			showPuzzles(lesson, entry);
		} catch (error) {
			console.error("Unable to open Shape Up puzzles", error);
			setNotice("Unable to open the puzzles.", "error");
		}
	}

	function showPuzzles(lesson, entry) {
		destroyOldBoard();
		state.guide = null;
		disposePuzzle = playPuzzles({
			lesson,
			boardHost: dom.learnboard,
			infoHost: dom.learninfo,
			focusBoard: applyWgoZoom,
			onReplay: () => showReplay(lesson, entry),
			onComplete: () => setLessonCompleted(lesson.id, true),
		});
		setNotice("");
	}

	function showReplay(lesson, entry) {
		if (renderGuide(lesson, entry)) return;

		destroyOldBoard();
		const card = element("div", "lesson-replay");
		const board = element("div", "lesson-replay-board");
		card.append(board);
		dom.learnboard.append(card);
		window.besogo.create(board, {
			sgf: lesson.sections[0].sgf,
			panels: "",
			coord: "western",
			variants: 0,
			tool: "navOnly",
			orient: "portrait",
			resize: "auto",
			maxwidth: 480,
			shadows: "off",
		});
		const editor = board.besogoEditor;
		const comment = element("p", "lesson-prompt");
		dom.learncomments.append(comment);
		dom.learncomments.classList.remove("hidden");
		const start = button("Start puzzles", () => showPuzzles(lesson, entry));
		const update = () => {
			const current = editor.getCurrent();
			comment.textContent = current.comment;
			start.disabled = current.children.length > 0;
		};
		editor.addListener(({ navChange }) => {
			if (navChange) update();
		});
		addGuideBoardControls(card, editor, editor.getRoot().children.length);
		dom.learninfo.append(start);
		void appendReferences(dom.learninfo, lesson.conceptReferences);
		update();
	}

	async function selectLesson(id, options = {}) {
		if (state.loading) return;
		const entry = findEntry(id);
		if (!entry) return;

		const historyMode = options.historyMode || "push";
		state.loading = true;
		state.requestToken += 1;
		const token = state.requestToken;
		state.selectedId = id;
		state.currentLesson = null;

		markSelected(id);
		updateHeader(entry);
		updateDocumentTitle(null);
		destroyOldBoard();
		state.guide = null;
		dom.related.hidden = true;
		dom.stage?.setAttribute("aria-busy", "true");
		setNotice("Loading lesson…");

		try {
			const lesson = await fetchJson(entry.file);
			if (token !== state.requestToken) return;
			if (
				!lesson ||
				!Array.isArray(lesson.sections) ||
				!lesson.sections.length
			) {
				throw new Error("This lesson has no sections.");
			}
			showReplay(lesson, entry);
			if (token !== state.requestToken) return;

			state.currentLesson = lesson;
			scheduleBesogoZoomAttach();
			updateHeader(entry, lesson);
			updateDocumentTitle(lesson);
			renderRelated(lesson);
			updateHistory(id, historyMode);
			rememberLesson(id);
			setNotice("");
		} catch (error) {
			if (token !== state.requestToken) return;
			console.error("Unable to open Shape Up lesson", error);
			const message = document.createElement("p");
			message.textContent = "Unable to open this lesson.";
			const detail = document.createElement("p");
			detail.className = "viewer-notice__detail";
			detail.textContent = String(error?.message || error);
			dom.learnboard.replaceChildren(message, detail);
			dom.learninfo.replaceChildren();
			setNotice(
				"Unable to open this lesson. See the message beside the board.",
				"error",
			);
		} finally {
			if (token === state.requestToken) {
				state.loading = false;
				dom.stage?.setAttribute("aria-busy", "false");
			}
		}
	}

	function selectAdjacent(delta) {
		const index = entryIndex(state.selectedId);
		const next = state.entries[index + delta];
		if (next) void selectLesson(next.id);
	}

	function bindEvents() {
		dom.lessonList.addEventListener("click", (event) => {
			const button = event.target.closest?.(".viewer-lesson");
			if (!button) return;
			const id = button.dataset.lessonId;
			if (id) void selectLesson(id);
		});

		dom.lessonSearch.addEventListener("input", () => {
			filterLessons(dom.lessonSearch.value);
		});

		dom.prevLesson.addEventListener("click", () => selectAdjacent(-1));
		dom.nextLesson.addEventListener("click", () => selectAdjacent(1));

		window.addEventListener("popstate", () => {
			const id = new URLSearchParams(window.location.search).get("lesson");
			if (id && id !== state.selectedId) {
				void selectLesson(id, { historyMode: "none" });
			}
		});

		document.addEventListener("keydown", (event) => {
			if (!event.altKey) return;
			if (event.key === "ArrowLeft") {
				event.preventDefault();
				selectAdjacent(-1);
			} else if (event.key === "ArrowRight") {
				event.preventDefault();
				selectAdjacent(1);
			}
		});
	}

	async function init() {
		cacheDom();
		bindEvents();
		installAutoZoom();

		try {
			const manifest = await fetchJson("manifest.json");
			state.entries = Array.isArray(manifest?.lessons) ? manifest.lessons : [];
			if (!state.entries.length) {
				throw new Error("The lesson manifest is empty.");
			}
			renderLessonList();

			const params = new URLSearchParams(window.location.search);
			let requested = params.get("lesson");
			if (!requested) {
				try {
					requested = window.localStorage.getItem(
						"shape-up-viewer:last-lesson",
					);
				} catch {
					requested = null;
				}
			}
			const entry = findEntry(requested) || state.entries[0];
			await selectLesson(entry.id, {
				historyMode: "replace",
			});
		} catch (error) {
			console.error("Unable to start Shape Up viewer", error);
			showFatal(
				"Unable to load the Shape Up! lesson index.",
				location.protocol === "file:"
					? "The viewer must be served over HTTP."
					: "Check that the lesson files are available.",
			);
		}
	}

	if (document.readyState === "loading") {
		document.addEventListener("DOMContentLoaded", init);
	} else {
		void init();
	}
})();
