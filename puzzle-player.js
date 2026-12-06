import { aletheia, appendReferences, button, element } from "./components.js";
import { isWrong, move, point, readPuzzle, values } from "./puzzle-sgf.js";

const { WGo, besogo } = window;

function columnLabel(index) {
	const code = 65 + index + (index >= 8 ? 1 : 0);
	return String.fromCharCode(code);
}

// WGo's built-in coordinate layer labels the full board, so its labels fall
// outside the canvas when a puzzle is zoomed to a local section. Label the
// visible section instead.
const visibleCoordinates = {
	grid: {
		draw(_args, board) {
			const section = board.getSection?.();
			if (!section) return;
			const minX = Math.max(0, section.left);
			const maxX = Math.min(board.size - 1, board.size - 1 - section.right);
			const minY = Math.max(0, section.top);
			const maxY = Math.min(board.size - 1, board.size - 1 - section.bottom);
			const left = board.getX(minX) - board.fieldWidth * 0.5;
			const right = board.getX(maxX) + board.fieldWidth * 0.5;
			const top = board.getY(minY) - board.fieldHeight * 0.5;
			const bottom = board.getY(maxY) + board.fieldHeight * 0.5;
			const fontSize = Math.max(9, Math.min(15, board.fieldWidth * 0.34));

			this.fillStyle = "#3f2e1f";
			this.textBaseline = "middle";
			this.textAlign = "center";
			this.font = `600 ${fontSize}px system-ui, sans-serif`;

			for (let x = minX; x <= maxX; x += 1) {
				const label = columnLabel(x);
				this.fillText(label, board.getX(x), top);
				this.fillText(label, board.getX(x), bottom);
			}
			for (let y = minY; y <= maxY; y += 1) {
				const label = String(board.size - y);
				this.fillText(label, left, board.getY(y));
				this.fillText(label, right, board.getY(y));
			}
		},
	},
};

function labelFor(coordinate, root) {
	const marker = values(root, "LB").find((value) =>
		value.startsWith(coordinate + ":"),
	);
	if (marker) return marker.slice(3);
	const { x, y } = point(coordinate);
	return "ABCDEFGHJKLMNOPQRST"[x] + (19 - y);
}

export function playPuzzles({
	lesson,
	boardHost,
	infoHost,
	focusBoard,
	onReplay,
	onComplete,
}) {
	const puzzles = lesson.sections.slice(1).map((section) => ({
		...readPuzzle(besogo.parseSgf(section.sgf)),
		references: section.conceptReferences,
	}));
	const completionKey = "lesson-complete-shape-up-viewer-" + lesson.id;
	let completed = false;
	let resizeObserver;
	let replyTimer;

	try {
		completed = localStorage.getItem(completionKey) === "true";
	} catch {
		// Private browsing can disable storage.
	}

	function disposeBoard() {
		clearTimeout(replyTimer);
		resizeObserver?.disconnect();
	}

	function showCompletion() {
		disposeBoard();
		boardHost.replaceChildren(
			element("p", "lesson-completion", lesson.title + " complete!"),
		);
		const actions = element("div", "lesson-actions");
		actions.append(
			button("Watch lesson replay", onReplay),
			button("Practice puzzles again", () => showPuzzle(0)),
		);
		infoHost.replaceChildren(
			element("p", "", "You finished all the puzzles in this lesson."),
			actions,
		);
		void appendReferences(infoHost, lesson.conceptReferences);
	}

	function showPuzzle(index) {
		disposeBoard();
		const { root, answers, size, color, references } = puzzles[index];
		const boardContainer = element("div", "lesson-puzzle-board");
		boardHost.replaceChildren(boardContainer);
		const board = new WGo.Board(boardContainer, {
			width: boardContainer.clientWidth || 280,
			size,
			stoneHandler: WGo.Board.drawHandlers.SHELL,
			background: "#e0bb6c",
		});
		board.addCustomObject(visibleCoordinates);
		const game = new WGo.Game(size);
		const colorValue = (stone) => (stone === "W" ? WGo.W : WGo.B);
		const playerColor = colorValue(color);
		game.turn = playerColor;
		let current = root;
		let locked = false;
		let markedAnswer = false;
		let lastComment = "";
		board.userStone = () => playerColor;
		board.isValidMove = (x, y) => !locked && game.isValid(x, y, playerColor);

		for (const [property, stone] of [
			["AB", WGo.B],
			["AW", WGo.W],
		]) {
			for (const coordinate of values(root, property)) {
				const position = point(coordinate);
				if (!position) continue;
				game.addStone(position.x, position.y, stone);
				board.addObject({ ...position, c: stone });
			}
		}
		for (const property of ["LB", "TR", "CR", "SQ", "MA"]) {
			for (const marker of values(root, property)) {
				const position = point(marker.slice(0, 2));
				if (position)
					board.addObject({
						...position,
						type: property,
						text: marker.slice(3),
					});
			}
		}

		const prompt = element("p", "lesson-prompt", values(root, "C").join("\n"));
		const status = element(
			"p",
			"lesson-feedback",
			(color === "W" ? "White" : "Black") + " to play. Find the best move.",
		);
		status.setAttribute("role", "status");
		const actions = element("div", "lesson-actions");
		infoHost.replaceChildren(
			aletheia(),
			element("h3", "", "Puzzle " + (index + 1) + " of " + puzzles.length),
			prompt,
			status,
			actions,
		);
		void appendReferences(infoHost, references, "Puzzle concepts");
		void appendReferences(
			infoHost,
			lesson.conceptReferences,
			"Lesson concepts",
		);

		resizeObserver = new ResizeObserver(() => {
			const width = boardContainer.clientWidth;
			if (width && width !== board.width / board.pixelRatio)
				board.setWidth(width);
		});
		resizeObserver.observe(boardContainer);

		function framePosition() {
			const next = current.children.map(move).filter((reply) => reply?.point);
			focusBoard(
				board,
				next.map((reply) => reply.point),
			);
		}

		function finish(correct, explanation) {
			locked = true;
			const answerLabels = [
				...new Set(
					answers
						.filter((answer) => answer.point)
						.map(({ coordinate }) => labelFor(coordinate, root)),
				),
			].join(" or ");
			status.dataset.result = correct ? "correct" : "wrong";
			status.textContent = correct
				? explanation || "Correct!"
				: (
						"Not quite. The correct move was " +
						answerLabels +
						". " +
						explanation
					).trim();

			if (!correct) {
				actions.append(
					button("Retry puzzle", () => showPuzzle(index)),
					button("Watch lesson replay", onReplay),
				);
			} else if (index + 1 < puzzles.length) {
				actions.append(button("Next puzzle", () => showPuzzle(index + 1)));
			} else {
				actions.append(
					button(completed ? "Finish lesson" : "Complete lesson", () => {
						completed = true;
						try {
							localStorage.setItem(completionKey, "true");
						} catch {
							// The completion screen also works in a storage-restricted session.
						}
						onComplete?.();
						showCompletion();
					}),
				);
			}
			actions.firstElementChild?.focus();
		}

		function advance(node) {
			const reply = move(node);
			if (reply?.point) {
				const { x, y } = reply.point;
				const stone = colorValue(reply.color);
				const captures = game.play(x, y, stone);
				if (!Array.isArray(captures)) {
					finish(false, "");
					return;
				}
				for (const captured of captures)
					board.removeObjectsAt(captured.x, captured.y);
				board.addObject({ x, y, c: stone });
			} else if (reply) {
				game.pass(colorValue(reply.color));
			}

			current = node;
			markedAnswer ||= values(node, "TE").length > 0;
			const comment = values(node, "C").join("\n").trim();
			if (isWrong(node) || !node.children.length) {
				const correct = !isWrong(node) && markedAnswer;
				finish(correct, comment || (correct ? lastComment : ""));
				return;
			}
			if (comment) {
				lastComment = comment;
				status.textContent = comment;
			}
			framePosition();
			const next = node.children[0];
			locked = move(next)?.color !== color;
			if (locked) replyTimer = setTimeout(() => advance(next), 500);
		}

		board.addEventListener("click", (x, y) => {
			if (!board.isValidMove(x, y)) return;
			const next = current.children.find((child) => {
				const reply = move(child);
				return (
					reply?.color === color && reply.point?.x === x && reply.point.y === y
				);
			});
			if (next) advance(next);
			else finish(false, "");
		});
		framePosition();
	}

	if (!puzzles.length) throw new Error("This lesson has no puzzles.");
	showPuzzle(0);
	return disposeBoard;
}
