const siteRoot = new URL("./", document.baseURI);

export function element(tag, className, content) {
	const node = document.createElement(tag);
	if (className) node.className = className;
	if (content !== undefined) node.textContent = content;
	return node;
}

export function button(label, action) {
	const control = element("button", "lesson-action", label);
	control.type = "button";
	control.addEventListener("click", action);
	return control;
}

export function aletheia() {
	const guide = element("div", "aletheia-guide");
	const portrait = element("span", "aletheia-guide__portrait");
	const image = element("img");
	image.src = new URL("assets/aletheia.webp", siteRoot);
	image.alt = "";
	portrait.append(image);
	const identity = element("span", "aletheia-guide__identity");
	identity.append(
		element("strong", "aletheia-guide__name", "Aletheia"),
		element("span", "aletheia-guide__role", "Your Go teacher"),
	);
	guide.append(portrait, identity);
	return guide;
}

const proverbRoot = new URL("proverb_database/", siteRoot);
let catalogue;
let dialog;
let frame;

function getCatalogue() {
	catalogue ??= fetch(new URL("static/contentIndex.json", proverbRoot))
		.then((response) => {
			if (!response.ok)
				throw new Error("Could not load the Proverb Database index.");
			return response.json();
		})
		.then(
			(data) =>
				new Map(Object.values(data).map(({ slug, title }) => [slug, title])),
		)
		.catch((error) => {
			catalogue = undefined;
			throw error;
		});
	return catalogue;
}

function openReference(url, title) {
	if (!dialog) {
		dialog = element("dialog", "proverb-dialog");
		dialog.setAttribute("aria-label", "Go Proverb Database");
		const bar = element("div", "proverb-dialog__bar");
		const browse = element("a", "", "Go Proverb Database");
		browse.href = proverbRoot;
		bar.append(
			browse,
			button("Close", () => dialog.close()),
		);
		frame = element("iframe");
		frame.addEventListener("load", () => {
			frame.contentDocument?.addEventListener("keydown", (event) => {
				if (event.key === "Escape") dialog.close();
			});
		});
		dialog.addEventListener("close", () => frame.removeAttribute("src"));
		dialog.append(bar, frame);
		document.body.append(dialog);
	}
	frame.title = title;
	frame.src = url;
	if (!dialog.open) dialog.showModal();
}

export async function appendReferences(
	parent,
	references,
	label = "Related concepts",
) {
	const ids = new Set(
		(references || [])
			.map(({ id }) => id)
			.filter((id) =>
				/^(terms|proverbs\/(?:Shapes|Strategies))\/[\w-]+$/.test(id),
			),
	);
	if (!ids.size) return;
	const section = element("section", "lesson-concepts");
	parent.append(section);
	try {
		const titles = await getCatalogue();
		const links = element("div", "lesson-actions");
		for (const id of ids) {
			const title = titles.get(id);
			if (title) {
				links.append(
					button(title, () =>
						openReference(new URL(id + ".html", proverbRoot), title),
					),
				);
			}
		}
		if (links.childElementCount)
			section.append(element("h3", "", label), links);
	} catch {
		const link = element("a", "", "Browse the Go Proverb Database");
		link.href = proverbRoot;
		section.append(link);
	}
}
