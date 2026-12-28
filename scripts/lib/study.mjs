// Keep the supplied HTML intact for indexing. Adapt the interactive controls
// only in the published copy, failing the build if a known format changes.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

function replace(source, pattern, replacement) {
  const updated = source.replace(pattern, () => replacement);
  if (updated === source) throw Error("Missing study integration point: " + pattern);
  return updated;
}

function lecture(html) {
  const marker = "/* BAIRD standard lecture controls.";
  html = replace(html, "<script>" + marker, '<script type="text/baird">' + marker);
  html = replace(html, /var KEY='baird-course-progress'[\s\S]*?\/\* ---- build ---- \*\//, `
var seen={};
if(Baird.state) Baird.state.seen.forEach(function(i){if(i<N)seen[i]=1});
function save(i){ Baird.slides(i,N,Object.keys(seen).map(Number)); }
C.home=Baird.home;
['prev','next'].forEach(function(k){if(C[k]&&!Baird.canOpen(C[k][1]))C[k]=null});
C.quiz=C.quiz.filter(function(item){return Baird.canOpen(item[1])});
`);
  // Older decks also save auxiliary slide state under shared browser keys.
  // Keep those widgets page-local. Only the standard tracker writes the bookmark.
  html = html.replaceAll("localStorage", "window.BairdDeck").replace(/<head[^>]*>/i, head => head +
    '<script>window.BairdDeck={getItem(k){return this[k]??null},setItem(k,v){this[k]=String(v)},removeItem(k){delete this[k]}};</script>');
  return replace(html, "\nsync();", "\nif(Baird.state)go(Baird.state.at);else sync();");
}

function quiz(script, id) {
  let s = script.replaceAll("localStorage", "Baird.storage")
    .replaceAll("location.reload()", "Baird.reset()")
    .replace(/(?:progress )?saved in this browser/gi, "saved to your account");
  const bind = (names, resets = []) => {
    s += "\nBaird.bind({" + names + "}," + JSON.stringify(resets) + ");";
  };
  if (id.includes("module2_day2_quiz")) {
    s = s.replaceAll("Math.random()", "Baird.random()");
    bind(s.includes("function selectOpt(")
      ? "startQuiz,selectOpt,submitQ,nextQ,prevQ,showResults,renderStart"
      : "startQuiz,selOpt,subQ,nQ,pQ,showRes,renderStart", ["renderStart"]);
  } else if (id.includes("quizzes/quiz_")) {
    bind("answer,restart", ["restart"]);
  } else if (id.includes("module1_day2_")) {
    bind("selectAnswer,submitQuiz");
  } else if (id.includes("module1_day3_")) {
    bind("pick");
  } else if (id.includes("module2_day1_")) {
    bind("pick,next,restart", ["restart"]);
  } else if (id.includes("module2_day3_")) {
    bind("startQuiz,selectOption,nextQuestion,showReview,restartQuiz", ["restartQuiz"]);
  } else if (id.includes("module3_day1_")) {
    bind(s.includes("function selectOpt(") ? "startQuiz,selectOpt,nextQ" : "startQuiz,pick,nextQ");
  } else if (id.includes("module3_day3_")) {
    // The original read path drops the first answer and doubles the current score.
    s = replace(s, /function loadState\(\)\s*\{[^\n]*\n[^\n]*\n\}/, "function loadState(){return null}");
    s = s.replace(/Baird\.storage\.(setItem|removeItem)\(KEY,?[^;]*;/g, "");
    bind("startQuiz,selectAnswer,nextQuestion,retakeQuiz", ["retakeQuiz"]);
  } else if (id.includes("module4-day1/quiz-3")) {
    s = replace(s, "document.getElementById('startBtn').onclick=()=>", "document.getElementById('startBtn').onclick=()=>beginRun();}\nfunction beginRun()")
      .replace("render();};\n}", "render();}");
    bind("beginRun,choose,next,startScreen", ["startScreen"]);
  } else if (id.includes("module4-day1/")) {
    s += "\nif(state.started)begin();";
  } else if (id.includes("module4-day2/")) {
    s = replace(s, "opts.forEach(btn=>btn.onclick=()=>{", "opts.forEach(btn=>btn.onclick=()=>recordPick(+btn.dataset.k)); window.performPick=(kIndex)=>{const btn=opts[kIndex];");
    s = replace(s, /\}\);\s*document.getElementById\('nextBtn'\).onclick=\(\)=>\{/, "};document.getElementById('nextBtn').onclick=()=>advanceRun();window.performNext=()=>{");
    s = replace(s, "document.getElementById('retry').onclick=()=>{", "document.getElementById('retry').onclick=()=>resetRun();window.performReset=()=>{");
    bind("recordPick:k=>performPick(k),advanceRun:()=>performNext(),resetRun:()=>performReset()", ["resetRun"]);
  } else if (id.includes("module5-weekend/")) {
    s = replace(s, "function showResult(){", "function showResult(){ Baird.storage.setItem('result','yes');");
    s = replace(s, "function render(){", "function render(){ Baird.storage.removeItem('result');");
    s = replace(s, "loadState(); render();", "loadState();const done=Baird.storage.getItem('result');render();if(done)showResult();");
  } else if (id.includes("module6-day1/")) {
    s = replace(s, "order=wrong.map", "Baird.practice(); order=wrong.map")
      .replace("s.order.length===Q.length", "s.order.length>0")
      .replace("var pos=0;", "var pos=idx;")
      .replace("pos++;draw()", "pos++;idx=pos;save();draw()")
      .replace("render();\n}else{paintTop()}", "if(order.length<Q.length)renderSubset(order,Q.length);else render();\n}else{paintTop()}")
      .replace("function reset(shuf){", "function reset(shuf){Baird.full();");
  } else if (id.includes("module6-day2/")) {
    s = replace(s, "function show(n){i=n;", "function show(n){i=n;Baird.storage.setItem('at',i);");
    s = replace(s, "function result(){", "function result(){Baird.storage.setItem('at','result');");
    s = replace(s, "show(first);", "if(Baird.storage.getItem('at')==='result')result();else show(Number(Baird.storage.getItem('at')??first));");
  } else if (id.includes("module6-day3/")) {
    s = replace(s, "function show(){", "if(saved)document.getElementById('resume').click();\n  function show(){");
    s = replace(s, "order=wrong;", "Baird.practice();order=wrong;").replace("()=>{order=QUESTIONS", "()=>{Baird.full();order=QUESTIONS");
  } else if (id.includes("module7-day1/")) {
    s = replace(s, /\n  intro\(\);\s*\}\)\(\);/, "\n  st=load(); if(st)render();else intro();\n})();");
    s = replace(s, "st = fresh(wrong);", "Baird.practice();st = fresh(wrong);").replaceAll("st = fresh();", "Baird.full();st = fresh();");
  } else if (id.includes("module7-day2/")) {
    s = replace(s, "const keep=s.shuffle;", "Baird.practice();const keep=s.shuffle;")
      .replace("s=fresh(s.shuffle)", "Baird.full();s=fresh(s.shuffle)");
  } else if (id.includes("module8-day1/")) {
    s = replace(s, "function retryWrong(){", "function retryWrong(){Baird.practice();")
      .replace("if(confirmReset()){", "if(confirmReset()){Baird.full();")
      .replace("function results(){", "function results(){Baird.storage.setItem('result','yes');")
      .replace("function render(){", "function render(){Baird.storage.removeItem('result');")
      .replace(/render\(\);\s*$/, "if(Baird.storage.getItem('result'))results();else render();");
  } else if (id.includes("module8-day2/")) {
    s = replace(s, "\nstart();", "\nif(st)render();else start();");
    s = replace(s, "function newRun(ids,shuf){", "function newRun(ids,shuf){if(ids.length===Q.length)Baird.full();else Baird.practice();");
  } else if (id.includes("module8-day3/")) {
    s = replace(s, "wrong.forEach(k=>delete", "Baird.practice();wrong.forEach(k=>delete")
      .replaceAll("onclick=()=>{st={", "onclick=()=>{Baird.full();st={");
  } else if (id.endsWith("implant-revision.html")) {
    s = replace(s, "items.forEach(q=>delete", "Baird.practice();items.forEach(q=>delete")
      .replace("s={a:{},f:{},n:1};all()", "Baird.full();s={a:{},f:{},n:1};all()");
    s = replace(s, /function persist\(\).*\n/, `function persist(){Baird.storage.setItem(key,JSON.stringify({...s,choice,ids:list.map(q=>q.n),mode:$('mode').value,topic:$('topic').value,groupName:custom?.name}))}
choice=s.choice||'';
`);
    s = replace(s, /render\(\);\s*$/, `if(s.ids?.length) {
  list=s.ids.map(n=>Q[n-1]);
  if(s.groupName)custom={qs:list,name:s.groupName};
  opts();$('topic').value=s.topic;$('mode').value=s.mode;
}
render();`);
    s = replace(s, "q.refs.map(z=>'<a", "q.refs.map(z=>z.code&&!Baird.canOpen(z.url)?'<span>Locked · '+esc(z.code)+' · '+esc(z.where)+' · '+esc(z.name)+'</span>':'<a");
  } else if (!s.includes("Baird.storage")) throw Error("Unsupported quiz " + id);
  return s;
}

export async function prepareStudy(output, catalog, revision) {
  const resources = [{ ...revision }];
  for (const module of catalog.modules) {
    for (const day of module.days || []) {
      for (const item of day.lectures) {
        for (const resource of item.materials || []) resources.push({ ...resource, courseId: module.courseId });
      }
    }
  }
  for (const { file, type, courseId } of resources) {
    let target = path.join(output, file);
    let html = await readFile(target, "utf8");
    const home = "/baird_implant_portal.html?course=" + courseId;
    html = html.replace(/(?:\.\.\/)+(?:Course%20Home|baird_implant_portal)\.html/g, home);
    html = html.replaceAll("in this browser", "in your account").replaceAll("on this device", "in your account");
    const legacy = file.match(/module3_day([23])_quiz/);
    if (legacy) {
      html = html.replaceAll('href="index.html"', 'href="' + home + '"')
        .replace(/href="(lecture|quiz)(?:_0)?([123])(?:_\w+)?\.html"/g, (_, kind, number) => {
          const target = resources.find(r => r.file.includes("module3_day" + legacy[1] + "_" + kind + number + "_"));
          return 'href="/' + target.file + '"';
        });
    }
    if (file === revision.file) {
      html = html.replace('<div class="brand">', '<a href="' + home + '" style="color:inherit">Course home</a><div class="brand">');
    }
    const inner = html.match(/<iframe src="\.\/(q[123]_files\/saved_resource.html)"/);
    if (inner) {
      await writeFile(target, html);
      target = path.join(path.dirname(target), inner[1]);
      // Remove the export service's network proxy and its blocking font links.
      html = (await readFile(target, "utf8"))
        .replace(/<script>[^]*?z_isUrlInWhitelist[^]*?<\/script>/, "")
        .replace(/<link [^>]*artifacts-cdn\.chatglm\.site[^>]*>/g, "");
    }
    const edition = createHash("sha256").update(html).digest("hex").slice(0, 16);
    try {
      if (type === "Lecture") {
        html = lecture(html);
      } else {
        const script = html.lastIndexOf("<script>");
        const end = html.indexOf("</script>", script);
        if (script < 0 || end < 0) throw Error("Missing quiz script");
        html = html.slice(0, script) + '<script type="text/baird">' + quiz(html.slice(script + 8, end), file) + html.slice(end);
      }
      const loader = '<script src="/assets/study-sync.js" data-edition="' + edition + '" data-file="' + file + '" data-course="' + courseId + '"></script>';
      html = replace(html, /<\/body>/i, loader + "</body>");
      await writeFile(target, html);
    } catch (error) { throw Error(file + ": " + error.message); }
  }
}
