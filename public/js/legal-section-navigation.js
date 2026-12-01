(() => {
    const readingLayout = document.querySelector(".legal-reading-layout");

    if (!readingLayout) {
        return;
    }

    const links = Array.from(
        readingLayout.querySelectorAll(
            '.legal-index a[href^="#"], .legal-mobile-index a[href^="#"]',
        ),
    );
    const sections = Array.from(readingLayout.querySelectorAll(".legal-section[id]"));
    const sectionIds = new Set(sections.map((section) => section.id));

    if (!links.length || !sections.length) {
        return;
    }

    function setCurrentSection(sectionId) {
        if (!sectionIds.has(sectionId)) {
            return;
        }

        links.forEach((link) => {
            const isCurrent = link.hash.slice(1) === sectionId;

            link.classList.toggle("is-current", isCurrent);

            if (isCurrent) {
                link.setAttribute("aria-current", "location");
            } else {
                link.removeAttribute("aria-current");
            }
        });
    }

    function syncWithHash() {
        const sectionId = decodeURIComponent(window.location.hash.slice(1));
        setCurrentSection(sectionId);
    }

    links.forEach((link) => {
        link.addEventListener("click", () => {
            setCurrentSection(link.hash.slice(1));

            const mobileIndex = link.closest(".legal-mobile-index");
            if (mobileIndex) {
                mobileIndex.open = false;
            }
        });
    });

    window.addEventListener("hashchange", syncWithHash);
    syncWithHash();
})();
