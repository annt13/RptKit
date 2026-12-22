export const css = `
*{box-sizing:border-box;scrollbar-color:var(--orca-muted-foreground) transparent;scrollbar-width:thin}
html,body{height:100%;margin:0;overflow:hidden}
#app{position:fixed;inset:0;display:grid;grid-template:auto minmax(0,1fr)/minmax(0,1fr) 270px;font:12px var(--orca-font-sans);color:var(--orca-foreground);background:var(--orca-background)}
button,input,select,textarea{font:inherit;color:inherit;background:var(--orca-background);border:1px solid var(--orca-border);border-radius:5px;padding:3px 7px;min-width:0}
button{cursor:pointer;background:transparent}button:hover:not(:disabled){background:var(--orca-accent)}
button:disabled{opacity:.4;cursor:default}button.on{background:var(--orca-accent);color:var(--orca-accent-foreground);border-color:var(--orca-ring)}
:focus-visible{outline:2px solid var(--orca-ring);outline-offset:-1px}
#bar{grid-column:1/3;display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:5px 8px;border-bottom:1px solid var(--orca-border)}
#bar .gap{width:1px;height:18px;margin:0 3px;background:var(--orca-border)}#bar input{width:150px}
#status{margin-left:auto;color:var(--orca-muted-foreground);white-space:nowrap}
#view{overflow:auto;background:var(--orca-muted);outline:none}
#paper{position:relative;width:max-content;margin:14px;user-select:none}
.sec{position:relative;margin-left:104px;background:#fff;color:#000;border-bottom:1px solid #9ab}
.sec.sup{background:repeating-linear-gradient(135deg,#fff 0 7px,#e9e9ec 7px 9px)}
.lab{position:absolute;left:-104px;top:0;width:100px;height:100%;min-height:16px;overflow:hidden;padding:1px 5px;font-size:11px;color:var(--orca-muted-foreground);cursor:pointer;border-bottom:1px solid var(--orca-border)}
.lab.tiny{width:11px;height:9px;min-height:0;top:-4px;padding:0;border:1px solid var(--orca-muted-foreground);border-radius:3px;background:var(--orca-background);z-index:3}
.lab:hover,.lab.on{background:var(--orca-accent);color:var(--orca-accent-foreground)}
.grip{position:absolute;left:0;right:0;bottom:-4px;height:7px;cursor:ns-resize;z-index:5}.grip:hover{background:#3b82f655}
.o{position:absolute;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.15;outline:1px dotted #b8c0cc;z-index:2;cursor:move}
.o.k3,.o.k4{z-index:1;outline:0;overflow:visible}.o.k1{color:#000}
.o.ph{background:#eef2f7;color:#556;font:11px sans-serif;display:grid;place-items:center;text-align:center}
.o.sup{opacity:.4}.o.locked{outline:1px dashed #dc2626;cursor:default}.o:hover{outline:1px solid #60a5fa}.o.sel{outline:2px solid #2563eb;overflow:visible;z-index:4}
.h{position:absolute;width:7px;height:7px;background:#fff;border:1px solid #2563eb;z-index:6}
.o textarea{position:absolute;inset:0;width:100%;height:100%;min-width:140px;min-height:36px;padding:0;border:0;border-radius:0;font:inherit;text-align:inherit;color:#000;background:#fffbe6;z-index:9;user-select:text}
#band{position:absolute;border:1px solid #2563eb;background:#2563eb22;z-index:20;pointer-events:none}
#side{display:flex;flex-direction:column;border-left:1px solid var(--orca-border);min-height:0}
#tabs{display:flex;gap:2px;padding:6px 5px;font-size:11px;border-bottom:1px solid var(--orca-border)}#tabs button{flex:auto;padding:3px 2px;white-space:nowrap}
#body{flex:1;overflow:auto;padding:8px;display:flex;flex-direction:column;gap:7px}
.row{display:grid;grid-template-columns:70px 1fr;gap:5px;align-items:center}.two{display:grid;grid-template-columns:1fr 1fr;gap:5px}
.two label{display:grid;grid-template-columns:14px 1fr;align-items:center;gap:4px}.line{display:flex;gap:4px;flex-wrap:wrap}.line button{flex:1}
input[type=color]{height:24px;padding:1px;width:100%}input[type=checkbox]{width:auto}
textarea{width:100%;resize:vertical;min-height:70px}textarea.code{font-family:var(--orca-font-mono);min-height:200px;white-space:pre;overflow:auto}
.muted{color:var(--orca-muted-foreground)}.err{color:var(--orca-destructive);white-space:pre-wrap}
.item{padding:3px 6px;border-radius:4px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:none}.item:hover,.item.on{background:var(--orca-accent)}
.list{flex:1;min-height:90px;overflow:auto}
#guide-x,#guide-y{position:absolute;background:#f43f5e;z-index:21;pointer-events:none}#guide-x{width:1px;top:0;bottom:0}#guide-y{height:1px;left:104px;right:0}
#pages{display:flex;flex-direction:column;align-items:center;gap:14px;padding:14px}#pages canvas{background:#fff;box-shadow:0 1px 6px #0006;flex:none}
#toast{position:fixed;left:14px;bottom:14px;max-width:60%;padding:8px 12px;border-radius:6px;background:var(--orca-popover);color:var(--orca-popover-foreground);border:1px solid var(--orca-destructive);z-index:50;white-space:pre-wrap}
#toast:empty{display:none}
details{border-top:1px solid var(--orca-border);padding-top:5px}summary{cursor:pointer;font-weight:600;padding:2px 0}
.grp{display:flex;flex-direction:column;gap:6px;margin-top:6px}.grp .line select{flex:1}.grp .row .line{flex-wrap:nowrap;align-items:center}
textarea.code.small{min-height:46px}
.ac{position:relative}.pop{position:absolute;left:0;right:0;top:100%;max-height:180px;overflow:auto;padding:3px;background:var(--orca-popover);color:var(--orca-popover-foreground);border:1px solid var(--orca-border);border-radius:5px;box-shadow:0 4px 12px #0003;z-index:30;font-family:var(--orca-font-mono)}
.crumb{font-weight:600;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card{display:flex;flex-direction:column;gap:4px;padding:5px;border:1px solid var(--orca-border);border-radius:5px}.card .line{align-items:center}
.name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.card .line button,.line .mini{flex:none}
.line:has(>.name){align-items:center}.path{overflow-wrap:anywhere}#body.busy{opacity:.6;pointer-events:none}
.o.cond{outline:1px dashed #d97706}.lab.flag:not(.tiny)::after{content:' •';color:#d97706}`
