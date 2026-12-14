  // ---------- round 27 ----------
  // Problems that repeat across runs: one open notice per problem above the board, with Fix, Snooze and Dismiss
  {
    const sn = document.getElementById("settings-notes");
    const notices = () => [...sn.querySelectorAll(".gary-problem")];
    const buttons = (n) => [...n.querySelectorAll("button")].map((b) => b.textContent);
    const CUT = { key: "snapshot-cut", title: "The snapshot was cut in 5 of the last 6 runs", text: "Each time it stopped at maxItems 150, so threads past that limit are missing from the board.", fix: { label: "Raise maxItems to 210", key: "maxItems", value: 210 } };
    const PUT = { key: "put:items:effortMinutes", title: "\"gary put items\" rejected documents for \"effortMinutes\" in 3 of the last 6 runs", text: "Workers write documents that break the check \"effortMinutes\". Check what the skills tell workers about it." };
    const inst = window.__board.instances[0];
    inst.problems = [CUT, PUT];
    window.dispatchEvent(new Event("board:info")); await wait(10);
    ok("problems: one notice per problem, open, with no collapsed list", notices().length === 2 && !sn.querySelector("details"));
    ok("problems: the title and the sentence show as text", notices()[0].querySelector("strong").textContent === CUT.title + "." && notices()[0].querySelector("p").textContent === CUT.title + ". " + CUT.text);
    ok("problems: one instance needs no instance name", !/widgets/.test(sn.textContent));
    ok("problems: a fix shows as the first button, then Snooze and Dismiss", buttons(notices()[0]).join() === "Raise maxItems to 210,Snooze 7 days,Dismiss" && notices()[0].querySelector("button").classList.contains("primary"));
    ok("problems: without a fix only Snooze and Dismiss", buttons(notices()[1]).join() === "Snooze 7 days,Dismiss");
    ok("problems: no counts of threads or minutes", !/\d+ (threads|items|min)/.test(sn.textContent));

    window.__calls.length = 0;
    window.__reply = () => ({ ok: true, result: "maxItems is 210 now. The next run uses it." });
    notices()[0].querySelector("button").click(); await wait(10);
    ok("problems: Fix sends the instance and the key, never a value", window.__calls.length === 1 && JSON.stringify(window.__calls[0]) === JSON.stringify({ tool: "problem_fix", instance: "widgets", key: "snapshot-cut" }), window.__calls);
    ok("problems: the result shows under the notice", /maxItems is 210 now/.test(notices()[0].querySelector(".problem-status").textContent));
    window.__reply = () => ({ ok: false, result: "This problem has cleared. Reload the board." });
    notices()[1].querySelectorAll("button")[1].click(); await wait(10);
    ok("problems: Dismiss sends problem_dismiss", window.__calls.at(-1).tool === "problem_dismiss" && window.__calls.at(-1).key === PUT.key);
    ok("problems: a refusal shows its reason and the buttons work again", /has cleared/.test(notices()[1].querySelector(".status.failed").textContent) && [...notices()[1].querySelectorAll("button")].every((b) => !b.disabled));
    window.__reply = () => ({ ok: true, result: { dryRun: true } });

    inst.problems = [{ key: "x", title: "<img src=x onerror=\"window.__problemInjected=1\">", text: "<b>bold</b>" }];
    window.dispatchEvent(new Event("board:info")); await wait(10);
    ok("problems: text from the server never becomes markup", !sn.querySelector("img") && !sn.querySelector("b") && !window.__problemInjected);

    // Several instances: All shows every instance's problems with its name, a tab only its own
    inst.problems = [CUT];
    window.__board.instances.push(window.__instanceInfo("gadgets", "contoso-gadgets", { problems: [PUT] }));
    applyBoardInfo(window.__board); await wait(10);
    setTab("all"); await wait(5);
    ok("problems: All shows the problems of every instance, each with its name", notices().map((n) => n.querySelector("strong").textContent.split(":")[0]).join() === "widgets,contoso-gadgets");
    setTab("gadgets"); await wait(5);
    ok("problems: an instance's tab shows only its own", notices().length === 1 && notices()[0].dataset.instance === "gadgets");
    setTab("all"); await wait(5);
    window.__board.instances.pop();
    delete inst.problems;
    applyBoardInfo(window.__board); await wait(10);
    ok("problems: no problems, no notice", notices().length === 0 && !sn.children.length);
  }
