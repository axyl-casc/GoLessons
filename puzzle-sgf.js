export function values(node, property) {
	return node.props.find(({ id }) => id === property)?.values || [];
}

export function point(coordinate) {
	return /^[a-s]{2}$/.test(coordinate)
		? { x: coordinate.charCodeAt(0) - 97, y: coordinate.charCodeAt(1) - 97 }
		: null;
}

export function move(node) {
	for (const color of ["B", "W"]) {
		const [coordinate] = values(node, color);
		if (coordinate !== undefined)
			return { color, coordinate, point: point(coordinate) };
	}
	return null;
}

export function isWrong(node) {
	return values(node, "BM").length > 0 || values(node, "DO").length > 0;
}

function hasAnswer(node) {
	return (
		!isWrong(node) &&
		(values(node, "TE").length > 0 || node.children.some(hasAnswer))
	);
}

export function readPuzzle(root) {
	const answers = root.children.filter(hasAnswer).map(move).filter(Boolean);
	const color = values(root, "PL")[0] || answers[0]?.color;
	const size = Number(values(root, "SZ")[0] || 19);
	if (
		size !== 19 ||
		!answers.some((answer) => answer.color === color && answer.point)
	) {
		throw new Error("The puzzle needs a marked solution on a 19 × 19 board.");
	}
	return { root, answers, size, color };
}
