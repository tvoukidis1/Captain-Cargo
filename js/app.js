const NavModule = (() => {
  const tabButtons = document.querySelectorAll(".tab-btn");
  const panels = document.querySelectorAll(".tab-panel");

  function activateTab(tabId) {
    tabButtons.forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tabId));
    panels.forEach((panel) => panel.classList.toggle("active", panel.id === tabId));
    if (tabId === "vessels") {
      VesselsModule.onShow();
    } else if (tabId === "ship-dashboard") {
      ShipDashboardModule.onShow();
    } else if (tabId === "wizard") {
      WizardModule.onShow();
    } else if (tabId === "offer") {
      OfferModule.onShow();
    } else if (tabId === "map-quick") {
      MapModule.quick.onShow();
    }
  }

  function init() {
    tabButtons.forEach((btn) => {
      btn.addEventListener("click", () => activateTab(btn.dataset.tab));
    });
  }

  return { init, activateTab };
})();

document.addEventListener("DOMContentLoaded", () => {
  NavModule.init();
  SettingsModule.init();
  VesselsModule.init();
  ShipDashboardModule.init();
  WizardModule.init();
  MapModule.init();
  MapModule.quick.init();
  OfferModule.init();
});
