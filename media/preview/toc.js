// 预览内容增量替换时保留用户选过的折叠状态。
const NARROW_WIDTH_PX = 900;
const ACTIVE_OFFSET_PX = 80;

let collapsed;
let nav;
let active;
let headings = [];
let needsIndex = true;
let frame = 0;

function applyCollapsed() {
	const value = collapsed ?? window.innerWidth < NARROW_WIDTH_PX;
	nav.classList.toggle("is-collapsed", value);
	nav.querySelector(".mtk-toc-sidebar-toggle")?.setAttribute("aria-expanded", String(!value));
}

function targetOf(link) {
	const fragment = link.getAttribute("href").slice(1);
	const direct = document.getElementById(fragment);
	if (direct) return direct;
	try {
		return document.getElementById(decodeURIComponent(fragment));
	} catch {
		return null;
	}
}

function updateIndex() {
	headings = [];
	for (const link of nav.querySelectorAll('a[href^="#"]')) {
		const target = targetOf(link);
		if (target)
			headings.push({ link, top: target.getBoundingClientRect().top + window.scrollY });
	}
	headings.sort((a, b) => a.top - b.top);
	needsIndex = false;
}

function highlight() {
	frame = 0;
	if (!nav?.isConnected || nav.classList.contains("is-collapsed")) return;
	if (needsIndex) updateIndex();

	const scroller = document.scrollingElement;
	const maxScroll = scroller.scrollHeight - scroller.clientHeight;
	const atBottom = maxScroll > 0 && window.scrollY >= maxScroll - 1;
	let lo = 0;
	let hi = headings.length;
	if (atBottom) lo = hi;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (headings[mid].top <= window.scrollY + ACTIVE_OFFSET_PX) lo = mid + 1;
		else hi = mid;
	}
	const next = headings[lo - 1]?.link;
	if (active !== next) {
		active?.classList.remove("is-active");
		active = next;
		active?.classList.add("is-active");
	}
}

function scheduleHighlight() {
	if (!frame && nav?.isConnected && !nav.classList.contains("is-collapsed"))
		frame = requestAnimationFrame(highlight);
}

function invalidateIndex() {
	needsIndex = true;
	scheduleHighlight();
}

function refresh() {
	nav = document.querySelector(".mtk-toc-sidebar");
	if (nav) applyCollapsed();
	invalidateIndex();
}

document.addEventListener("click", event => {
	const toggle =
		event.target instanceof Element ? event.target.closest(".mtk-toc-sidebar-toggle") : null;
	if (!nav || !toggle || !nav.contains(toggle)) return;
	collapsed = !nav.classList.contains("is-collapsed");
	applyCollapsed();
	invalidateIndex();
});

window.addEventListener("scroll", scheduleHighlight, { passive: true });
window.addEventListener("resize", refresh);
window.addEventListener("vscode.markdown.updateContent", refresh);
document.addEventListener("load", invalidateIndex, true);
document.fonts?.addEventListener("loadingdone", invalidateIndex);
new ResizeObserver(invalidateIndex).observe(document.body);
new MutationObserver(refresh).observe(document.body, {
	childList: true,
	subtree: true,
	characterData: true,
});
refresh();
