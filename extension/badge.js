/* One toolbar state per tab. No site text is sent to the service worker. */
const palette = {idle:"#64748b", scanning:"#245bff", clear:"#047857", review:"#b45309", high:"#b91c1c"};
const labels = {idle:"No assessment", scanning:"Checking locally", clear:"No flags in checked items", review:"Review findings", high:"Repeated discrepancies"};
async function paint(tabId, level, count = 0) {
  const canvas = new OffscreenCanvas(32,32);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = palette[level];
  ctx.beginPath();
  ctx.roundRect(0,0,32,32,8);
  ctx.fill();
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(14,14,8,0,2*Math.PI);
  ctx.moveTo(20,20);
  ctx.lineTo(26,26);
  ctx.stroke();
  const scope = tabId == null ? {} : {tabId};
  await Promise.all([
    chrome.action.setIcon({...scope,imageData:ctx.getImageData(0,0,32,32)}),
    chrome.action.setBadgeBackgroundColor({...scope,color:palette[level]}),
    chrome.action.setBadgeText({...scope,text:count ? String(count) : ""}),
    chrome.action.setTitle({...scope,title:"DarkLens · "+labels[level]+(count ? " ("+count+")":"")})
  ]);
}
paint(null,"idle").catch(()=>{});
chrome.tabs.onUpdated.addListener((id, change)=>{
  if (change.status === "loading") paint(id,"idle").catch(()=>{});
});
chrome.runtime.onMessage.addListener((msg,sender,respond)=>{
  if (msg.dl === "open") {
    if (sender.tab?.id == null || sender.frameId !== 0) return;
    chrome.sidePanel.open({tabId:sender.tab.id}).then(()=>respond(true),()=>respond(false));
    return true;
  }
  if (msg.dl === "badge" && Object.hasOwn(palette,msg.level)) {
    const tabId = sender.tab?.id ?? (Number.isInteger(msg.tabId) ? msg.tabId : null);
    if (tabId == null || (sender.tab != null && sender.frameId !== 0)) return;
    paint(tabId,msg.level,msg.count).then(()=>respond(true),()=>respond(false));
    return true;
  }
});
chrome.permissions.onRemoved.addListener(async () => {
  const scripts = await chrome.scripting.getRegisteredContentScripts();
  for (const script of scripts.filter(s=>s.id.startsWith("shield:"))) {
    if (!await chrome.permissions.contains({origins:script.matches})) {
      await chrome.scripting.unregisterContentScripts({ids:[script.id]}).catch(()=>{});
      await chrome.storage.local.remove(script.id);
    }
  }
});
