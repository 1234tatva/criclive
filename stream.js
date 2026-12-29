/* ==========================================================================
   CricLive — Live Video Streaming (WebRTC + Firebase Signaling + QR Camera)
   & Broadcast TV Score Overlay (Matches Uploaded Broadcast References)
   ========================================================================== */
(function () {
  "use strict";

  var ICE_CONFIG = {
    iceServers: [
      { urls: "stun:stun.l.google.com:19302" },
      { urls: "stun:stun1.l.google.com:19302" }
    ]
  };

  var activeViewer = null;
  var activeBroadcaster = null;
  var activeOverlayTimer = null;

  function esc(str) {
    return String(str === undefined || str === null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getCloudBaseUrl() {
    var raw = (window.CRIC_CLOUD_SYNC_URL || window.CRIC_CLOUD_URL || "").trim();
    if (!raw) {
      try { raw = (localStorage.getItem("criclive_cloud_url") || "").trim(); } catch (e) {}
    }
    return raw.replace(/\/+$/, "");
  }

  function streamPath(tid, mid, sub) {
    var base = getCloudBaseUrl();
    if (!base) return "";
    return base + "/streams/" + encodeURIComponent(tid) + "/" + encodeURIComponent(mid) + (sub ? "/" + sub : "") + ".json";
  }

  function fbGet(tid, mid, sub) {
    var url = streamPath(tid, mid, sub);
    if (!url) return Promise.resolve(null);
    return fetch(url).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  }

  function fbPut(tid, mid, sub, data) {
    var url = streamPath(tid, mid, sub);
    if (!url) return Promise.resolve(false);
    return fetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }

  function fbPatch(tid, mid, sub, data) {
    var url = streamPath(tid, mid, sub);
    if (!url) return Promise.resolve(false);
    return fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data)
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }

  function fbDelete(tid, mid, sub) {
    var url = streamPath(tid, mid, sub);
    if (!url) return Promise.resolve(false);
    return fetch(url, { method: "DELETE" }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }

  function getGDriveUploadUrl() {
    var raw = (window.CRIC_GDRIVE_UPLOAD_URL || "").trim();
    if (!raw) {
      try { raw = (localStorage.getItem("criclive_gdrive_url") || "").trim(); } catch (e) {}
    }
    return raw;
  }

  function buildBroadcasterUrl(tid, mid) {
    var base = window.location.origin + window.location.pathname;
    var cloud = getCloudBaseUrl();
    var gdrive = getGDriveUploadUrl();
    var qs = "?stream=1&tid=" + encodeURIComponent(tid) + "&mid=" + encodeURIComponent(mid);
    if (cloud) qs += "&cloud=" + encodeURIComponent(cloud);
    if (gdrive) qs += "&gdrive=" + encodeURIComponent(gdrive);
    return base + qs;
  }

  function toEmbedUrl(url) {
    var u = String(url || "").trim();
    if (!u) return { type: "none", url: "" };
    // YouTube
    var yt = u.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/live\/|youtube\.com\/embed\/)([A-Za-z0-9_-]{6,})/);
    if (yt) return { type: "iframe", url: "https://www.youtube.com/embed/" + yt[1] + "?autoplay=1&rel=0" };
    // Google Drive file
    var gd = u.match(/drive\.google\.com\/file\/d\/([A-Za-z0-9_-]+)/);
    if (gd) return { type: "iframe", url: "https://drive.google.com/file/d/" + gd[1] + "/preview" };
    // Direct video
    if (/\.(mp4|webm|ogg|m3u8)(\?|$)/i.test(u)) return { type: "video", url: u };
    return { type: "iframe", url: u };
  }

  function logoHtml(team, cls) {
    if (team && team.logo) {
      return '<img class="' + esc(cls || "bc-logo-img") + '" src="' + esc(team.logo) + '" alt="' + esc(team.code || "") + '" />';
    }
    var col = (team && team.color) || "#009270";
    var code = (team && team.code) || "TM";
    return '<span class="' + esc(cls || "bc-logo-img") + ' bc-logo-badge" style="background:' + esc(col) + ';">' + esc(code.slice(0, 3)) + "</span>";
  }

  /* ---------- Broadcast Pre-Match / Waiting VS Screen (Ref Image 2) ---------- */
  function buildVsScreenHtml(match, state, statusMsg, replayBtnHtml) {
    var E = window.CricEngine;
    var t1 = E.getTeam(state, match.team1Id);
    var t2 = E.getTeam(state, match.team2Id);
    var tourneyName = (state && state.tournament && state.tournament.name) || "CRICLIVE";
    var stage = match.stage || "MATCH " + (match.matchNo || "");
    var venue = match.venue || (state && state.tournament && state.tournament.subtitle) || "Live on CricLive";

    return (
      '<div class="bc-vs-screen">' +
      '<div class="bc-vs-ribbon-wrap">' +
      '<div class="bc-vs-tourney">' + esc(tourneyName.toUpperCase()) + "</div>" +
      '<div class="bc-vs-stage">' + esc(stage.toUpperCase()) + "</div>" +
      "</div>" +
      '<div class="bc-vs-main">' +
      '<div class="bc-vs-side">' +
      '<div class="bc-vs-shield">' + logoHtml(t1, "bc-vs-logo") + "</div>" +
      '<div class="bc-vs-team-bar">' + esc((t1 ? t1.name : "TEAM 1").toUpperCase()) + "</div>" +
      "</div>" +
      '<div class="bc-vs-center">VS</div>' +
      '<div class="bc-vs-side">' +
      '<div class="bc-vs-shield">' + logoHtml(t2, "bc-vs-logo") + "</div>" +
      '<div class="bc-vs-team-bar">' + esc((t2 ? t2.name : "TEAM 2").toUpperCase()) + "</div>" +
      "</div>" +
      "</div>" +
      '<div class="bc-vs-venue">' + esc(venue) + "</div>" +
      '<div class="bc-vs-status">' + esc(statusMsg || "Waiting for camera feed...") + (replayBtnHtml || "") + "</div>" +
      "</div>"
    );
  }

  /* ---------- Broadcast Bottom TV Score Ticker Bar (Ref Image 1) ---------- */
  function buildScoreOverlayHtml(match, state) {
    var E = window.CricEngine;
    if (!match || !state) return "";
    var t1 = E.getTeam(state, match.team1Id);
    var t2 = E.getTeam(state, match.team2Id);
    var innings = match.innings || [];

    if (!innings.length) {
      return (
        '<div class="bc-ticker">' +
        '<div class="bc-ticker-flag left">' + logoHtml(t1, "bc-ticker-logo") + "</div>" +
        '<div class="bc-ticker-batters" style="justify-content:center;font-weight:800;color:#1e293b;">' + esc(t1 ? t1.name : "Team 1") + "</div>" +
        '<div class="bc-ticker-center">' +
        '<div class="bc-ticker-main-row">' +
        '<span class="bc-ticker-match">' + esc((t1 ? t1.code : "T1") + " v " + (t2 ? t2.code : "T2")) + "</span>" +
        '<span class="bc-ticker-score-pill">TOSS / SOON</span>' +
        '<span class="bc-ticker-overs">' + esc(match.overs || 6) + " OVERS</span>" +
        "</div>" +
        '<div class="bc-ticker-sub">' + esc(match.scheduledTime || "LIVE STREAM READY") + "</div>" +
        "</div>" +
        '<div class="bc-ticker-bowler" style="justify-content:center;font-weight:800;color:#1e293b;">' + esc(t2 ? t2.name : "Team 2") + "</div>" +
        '<div class="bc-ticker-flag right">' + logoHtml(t2, "bc-ticker-logo") + "</div>" +
        "</div>"
      );
    }

    var idx = Math.min(innings.length - 1, Math.max(0, Number(match.currentInningsIndex) || 0));
    var inn = innings[idx];
    var sc = E.computeInnings(inn, state);
    var batTeam = sc.batTeam || t1;
    var bowlTeam = sc.bowlTeam || t2;

    var striker = inn.strikerId ? sc.batterMap[inn.strikerId] : null;
    var nonStriker = inn.nonStrikerId ? sc.batterMap[inn.nonStrikerId] : null;
    var bowler = inn.currentBowlerId ? sc.bowlerMap[inn.currentBowlerId] : (inn.lastBowlerId ? sc.bowlerMap[inn.lastBowlerId] : null);

    var batter1Html = striker
      ? '<div class="bc-bat-row is-striker"><span class="bc-bat-name"><span class="bc-strike-arrow">▸</span>' + esc(striker.name.toUpperCase()) + '</span><span class="bc-bat-runs"><strong>' + striker.runs + "</strong> <small>" + striker.balls + "</small></span></div>"
      : '<div class="bc-bat-row"><span class="bc-bat-name">—</span><span class="bc-bat-runs"></span></div>';
    var batter2Html = nonStriker
      ? '<div class="bc-bat-row"><span class="bc-bat-name">' + esc(nonStriker.name.toUpperCase()) + '</span><span class="bc-bat-runs"><strong>' + nonStriker.runs + "</strong> <small>" + nonStriker.balls + "</small></span></div>"
      : '<div class="bc-bat-row"><span class="bc-bat-name">—</span><span class="bc-bat-runs"></span></div>';

    var pbRules = E.getTournamentRules(state);
    var isNextPB = match.status === "live" && E.isPowerBallDelivery(null, sc.legalBalls, state);
    var pbChip = isNextPB ? '<span class="bc-pb-chip">⚡ PB ×' + pbRules.powerBallMultiplier + "</span>" : "";

    var subText = "";
    if (match.status === "completed") {
      subText = (match.resultText || "MATCH COMPLETED").toUpperCase();
    } else if (idx === 1 || idx === 3) {
      var prevSum = E.computeInnings(innings[idx - 1], state);
      var target = prevSum.runs + 1;
      var maxBalls = (idx >= 2 ? 1 : (Number(match.overs) || 6)) * 6;
      var need = Math.max(0, target - sc.runs);
      var left = Math.max(0, maxBalls - sc.legalBalls);
      subText = need === 0 ? (batTeam ? batTeam.code : "TEAM") + " WON" : "NEED " + need + " RUNS FROM " + left + " BALLS";
    } else {
      subText = (idx >= 2 ? "SUPER OVER · " : "") + "CRR " + sc.runRate + " · " + (batTeam ? batTeam.code : "") + " BATTING";
    }

    var ovBalls = sc.currentOverBalls.length > 0
      ? sc.currentOverBalls
      : (sc.overs.length ? sc.overs[sc.overs.length - 1].balls : []);
    var ballsHtml = "";
    for (var i = 0; i < 6; i++) {
      var b = ovBalls[i];
      if (b) {
        var lbl = b.badgeLabel === "•" ? "0" : b.badgeLabel;
        var cls = "bc-ball" + (b.wicket ? " is-w" : (b.runsOffBat === 4 ? " is-4" : (b.runsOffBat === 6 ? " is-6" : (b.extraType ? " is-ex" : ""))));
        ballsHtml += '<span class="' + cls + '">' + esc(lbl) + "</span>";
      } else {
        ballsHtml += '<span class="bc-ball is-empty"></span>';
      }
    }

    var bwHtml = bowler
      ? '<div class="bc-bw-top"><span class="bc-bw-name">' + esc(bowler.name.toUpperCase()) + '</span><span class="bc-bw-fig"><strong>' + bowler.wickets + "-" + bowler.runs + "</strong> <small>" + esc(bowler.oversText) + "</small></span></div>"
      : '<div class="bc-bw-top"><span class="bc-bw-name">BOWLER</span><span class="bc-bw-fig">—</span></div>';

    return (
      '<div class="bc-ticker">' +
      '<div class="bc-ticker-flag left">' + logoHtml(batTeam, "bc-ticker-logo") + "</div>" +
      '<div class="bc-ticker-batters">' + batter1Html + batter2Html + "</div>" +
      '<div class="bc-ticker-center">' +
      '<div class="bc-ticker-main-row">' +
      '<span class="bc-ticker-match">' + esc((batTeam ? batTeam.code : "T1") + " v " + (bowlTeam ? bowlTeam.code : "T2")) + "</span>" +
      '<span class="bc-ticker-score-pill">' + sc.runs + "-" + sc.wickets + "</span>" +
      pbChip +
      '<span class="bc-ticker-overs">' + esc(sc.oversText) + " OVERS</span>" +
      "</div>" +
      '<div class="bc-ticker-sub">' + esc(subText) + "</div>" +
      "</div>" +
      '<div class="bc-ticker-bowler">' + bwHtml + '<div class="bc-bw-balls">' + ballsHtml + "</div></div>" +
      '<div class="bc-ticker-flag right">' + logoHtml(bowlTeam, "bc-ticker-logo") + "</div>" +
      "</div>"
    );
  }

  /* ---------- Viewer Modal ("Watch Live" / "Watch Match") ---------- */
  function stopViewer() {
    if (activeOverlayTimer) { clearInterval(activeOverlayTimer); activeOverlayTimer = null; }
    if (activeViewer) {
      activeViewer.stopped = true;
      if (activeViewer.pollTimer) clearInterval(activeViewer.pollTimer);
      if (activeViewer.pc) { try { activeViewer.pc.close(); } catch (e) {} }
      if (activeViewer.viewerId && activeViewer.tid && activeViewer.mid) {
        fbDelete(activeViewer.tid, activeViewer.mid, "viewers/" + activeViewer.viewerId);
      }
      activeViewer = null;
    }
  }

  function openViewerModal(matchId, getStateFn) {
    stopViewer();
    var state = getStateFn();
    if (!state) return;
    var match = (state.matches || []).find(function (m) { return m.id === matchId; });
    if (!match) return;
    var tid = state.id || "tr_mdl";
    var replayUrl = match.replayUrl || "";

    var overlay = document.createElement("div");
    overlay.className = "bc-modal-backdrop";
    overlay.id = "bcViewerModal";
    overlay.innerHTML =
      '<div class="bc-player-shell" id="bcPlayerShell">' +
      '<div class="bc-topbar">' +
      '<div class="bc-topbar-left">' +
      '<span class="bc-live-dot" id="bcLiveStatus">● CONNECTING</span>' +
      '<span class="bc-topbar-title">' + esc((state.tournament && state.tournament.name) || "CricLive") + " · Match " + esc(match.matchNo || "") + "</span>" +
      "</div>" +
      '<div class="bc-topbar-right">' +
      '<button class="bc-icon-btn" id="bcFsBtn" type="button" title="Fullscreen">⛶ Fullscreen</button>' +
      '<button class="bc-icon-btn is-close" id="bcCloseBtn" type="button">✕ Close</button>' +
      "</div></div>" +
      '<div class="bc-stage" id="bcStage">' +
      '<video id="bcLiveVideo" class="bc-video hidden" autoplay playsinline></video>' +
      '<canvas id="bcReplayCanvas" class="bc-video hidden" width="640" height="360"></canvas>' +
      '<div id="bcReplayStinger" class="bc-replay-stinger hidden"><div class="bc-stinger-inner"><span class="bc-stinger-tag">↺ INSTANT</span><span class="bc-stinger-word">REPLAY</span></div></div>' +
      '<div id="bcReplayMount" class="bc-replay-mount hidden"></div>' +
      '<div id="bcVsMount" class="bc-vs-mount">' + buildVsScreenHtml(match, state, "Connecting to live stream...") + "</div>" +
      '<div id="bcOverlayMount" class="bc-overlay-mount">' + buildScoreOverlayHtml(match, state) + "</div>" +
      "</div></div>";
    document.body.appendChild(overlay);

    var liveVideo = document.getElementById("bcLiveVideo");
    var replayCanvas = document.getElementById("bcReplayCanvas");
    var replayCtx = replayCanvas ? replayCanvas.getContext("2d") : null;
    var replayStinger = document.getElementById("bcReplayStinger");
    var replayMount = document.getElementById("bcReplayMount");
    var vsMount = document.getElementById("bcVsMount");
    var overlayMount = document.getElementById("bcOverlayMount");
    var statusBadge = document.getElementById("bcLiveStatus");
    var playerShell = document.getElementById("bcPlayerShell");

    function showReplay(url) {
      var emb = toEmbedUrl(url);
      if (emb.type === "none") return;
      liveVideo.classList.add("hidden");
      vsMount.classList.add("hidden");
      replayMount.classList.remove("hidden");
      statusBadge.textContent = "▶ REPLAY";
      statusBadge.className = "bc-live-dot is-replay";
      if (emb.type === "video") {
        replayMount.innerHTML = '<video class="bc-video" src="' + esc(emb.url) + '" controls autoplay playsinline></video>';
      } else {
        replayMount.innerHTML = '<iframe class="bc-iframe" src="' + esc(emb.url) + '" allow="autoplay; fullscreen" allowfullscreen></iframe>';
      }
    }

    var fsBtn = document.getElementById("bcFsBtn");
    var isPseudoFs = false;

    function updateFsLabel() {
      var active = !!(document.fullscreenElement || isPseudoFs);
      fsBtn.textContent = active ? "✕ Exit Full" : "⛶ Fullscreen";
    }

    function exitLandscapeFullscreen() {
      isPseudoFs = false;
      playerShell.classList.remove("is-forced-landscape");
      if (screen.orientation && screen.orientation.unlock) {
        try { screen.orientation.unlock(); } catch (e) {}
      }
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(function () {});
      }
      updateFsLabel();
    }

    document.getElementById("bcCloseBtn").onclick = function () {
      exitLandscapeFullscreen();
      stopViewer();
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
    };

    fsBtn.onclick = function () {
      if (document.fullscreenElement || isPseudoFs) {
        exitLandscapeFullscreen();
        return;
      }
      var tryCssRotateFallback = function () {
        isPseudoFs = true;
        if (window.innerHeight > window.innerWidth) {
          playerShell.classList.add("is-forced-landscape");
        }
        updateFsLabel();
      };
      if (playerShell.requestFullscreen) {
        playerShell.requestFullscreen().then(function () {
          if (screen.orientation && screen.orientation.lock) {
            screen.orientation.lock("landscape").catch(function () {
              // Browsers like iOS Safari ignore orientation lock — rotate cleanly via CSS
              if (window.innerHeight > window.innerWidth) {
                playerShell.classList.add("is-forced-landscape");
                isPseudoFs = true;
              }
            });
          } else if (window.innerHeight > window.innerWidth) {
            playerShell.classList.add("is-forced-landscape");
            isPseudoFs = true;
          }
          updateFsLabel();
        }).catch(tryCssRotateFallback);
      } else {
        tryCssRotateFallback();
      }
    };

    playerShell.addEventListener("fullscreenchange", function () {
      if (!document.fullscreenElement) {
        isPseudoFs = false;
        playerShell.classList.remove("is-forced-landscape");
      }
      updateFsLabel();
    });

    // Keep broadcast score ticker continuously synced with live CricLive state
    activeOverlayTimer = setInterval(function () {
      var st = getStateFn();
      if (!st) return;
      var m = (st.matches || []).find(function (x) { return x.id === matchId; });
      if (!m) return;
      overlayMount.innerHTML = buildScoreOverlayHtml(m, st);
    }, 1000);

    // If match already completed and has a saved replay, play it immediately
    if (match.status === "completed" && replayUrl) {
      showReplay(replayUrl);
      return;
    }

    if (!getCloudBaseUrl()) {
      vsMount.innerHTML = buildVsScreenHtml(match, state, "Cloud Live Sync is not configured yet.");
      statusBadge.textContent = "● OFFLINE";
      statusBadge.className = "bc-live-dot is-wait";
      return;
    }

    var viewerId = "v_" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    var vObj = {
      tid: tid, mid: matchId, viewerId: viewerId,
      pc: null, pollTimer: null, stopped: false, connected: false,
      lastSessionId: null, offered: false, iceSent: 0,
      lastReplayId: null, inInstantReplay: false, replayFallbackTimer: null
    };
    activeViewer = vObj;

    function exitInstantReplay() {
      if (!vObj.inInstantReplay) return;
      vObj.inInstantReplay = false;
      if (vObj.replayFallbackTimer) { clearTimeout(vObj.replayFallbackTimer); vObj.replayFallbackTimer = null; }
      if (vObj.replayPlayTimer) { clearInterval(vObj.replayPlayTimer); vObj.replayPlayTimer = null; }
      if (vObj.replayStingerTimer) { clearTimeout(vObj.replayStingerTimer); vObj.replayStingerTimer = null; }
      if (replayStinger) replayStinger.classList.add("hidden");
      if (replayCanvas) replayCanvas.classList.add("hidden");
      if (vObj.connected) {
        liveVideo.classList.remove("hidden");
        liveVideo.play().catch(function () {});
        statusBadge.textContent = "● LIVE";
        statusBadge.className = "bc-live-dot is-live";
      } else {
        vsMount.classList.remove("hidden");
        statusBadge.textContent = "● WAITING";
        statusBadge.className = "bc-live-dot is-wait";
      }
    }

    function playInstantReplay(rp) {
      if (!rp || !Array.isArray(rp.frames) || !rp.frames.length || !replayCanvas || !replayCtx) return;
      vObj.lastReplayId = rp.id;
      vObj.inInstantReplay = true;
      liveVideo.classList.add("hidden");
      vsMount.classList.add("hidden");
      replayMount.classList.add("hidden");
      replayCanvas.classList.remove("hidden");

      var frames = rp.frames;
      var totalDurationMs = (Number(rp.duration) || 10) * 1000;
      var frameIntervalMs = Math.max(80, Math.round(totalDurationMs / frames.length));
      var idx = 0;

      // Preload images smoothly so playback never flickers
      var imgs = frames.map(function (src) {
        var im = new Image();
        im.src = src;
        return im;
      });

      function renderFrame(i) {
        var im = imgs[i];
        if (im && im.complete && im.naturalWidth > 0) {
          replayCtx.fillStyle = "#000";
          replayCtx.fillRect(0, 0, replayCanvas.width, replayCanvas.height);
          replayCtx.drawImage(im, 0, 0, replayCanvas.width, replayCanvas.height);
        }
        var secsLeft = Math.max(0, Math.ceil(((frames.length - i) * frameIntervalMs) / 1000));
        statusBadge.textContent = "↺ REPLAY · " + secsLeft + "s";
        statusBadge.className = "bc-live-dot is-instant-replay";
      }

      renderFrame(0);
      function startReplayPlayback() {
        if (!vObj.inInstantReplay || vObj.stopped) return;
        if (replayStinger) replayStinger.classList.add("hidden");
        replayCanvas.classList.remove("hidden");
        renderFrame(0);
        if (vObj.replayPlayTimer) clearInterval(vObj.replayPlayTimer);
        vObj.replayPlayTimer = setInterval(function () {
          if (!vObj.inInstantReplay || vObj.stopped) {
            clearInterval(vObj.replayPlayTimer);
            vObj.replayPlayTimer = null;
            return;
          }
          idx += 1;
          if (idx >= imgs.length) {
            exitInstantReplay();
            return;
          }
          renderFrame(idx);
        }, frameIntervalMs);
        if (vObj.replayFallbackTimer) clearTimeout(vObj.replayFallbackTimer);
        vObj.replayFallbackTimer = setTimeout(exitInstantReplay, totalDurationMs + 3000);
      }

      // Show big broadcast "REPLAY" stinger graphic first, then hide it and play the replay clip!
      if (replayStinger) {
        replayCanvas.classList.add("hidden");
        replayStinger.classList.remove("hidden");
        statusBadge.textContent = "↺ REPLAY";
        statusBadge.className = "bc-live-dot is-instant-replay";
        if (vObj.replayStingerTimer) clearTimeout(vObj.replayStingerTimer);
        vObj.replayStingerTimer = setTimeout(startReplayPlayback, 1300);
      } else {
        startReplayPlayback();
      }
    }

    function startPeerForSession(sessionId) {
      if (vObj.stopped) return;
      if (vObj.pc) { try { vObj.pc.close(); } catch (e) {} }
      vObj.lastSessionId = sessionId;
      vObj.offered = false;
      vObj.iceSent = 0;

      var pc = new RTCPeerConnection(ICE_CONFIG);
      vObj.pc = pc;

      pc.ontrack = function (ev) {
        if (ev.streams && ev.streams[0]) {
          liveVideo.srcObject = ev.streams[0];
          vObj.connected = true;
          if (!vObj.inInstantReplay) {
            liveVideo.classList.remove("hidden");
            vsMount.classList.add("hidden");
            replayMount.classList.add("hidden");
            statusBadge.textContent = "● LIVE";
            statusBadge.className = "bc-live-dot is-live";
            liveVideo.play().catch(function () {});
          }
        }
      };

      pc.onicecandidate = function (ev) {
        if (ev.candidate && !vObj.stopped) {
          fbPut(tid, matchId, "viewers/" + viewerId + "/viewerIce/" + (vObj.iceSent++), ev.candidate.toJSON());
        }
      };

      pc.onconnectionstatechange = function () {
        if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
          vObj.connected = false;
          statusBadge.textContent = "● RECONNECTING";
          statusBadge.className = "bc-live-dot is-wait";
        }
      };

      fbPut(tid, matchId, "viewers/" + viewerId, {
        sessionId: sessionId,
        requestedAt: Date.now()
      });
    }

    var iceAdded = {};
    function pollSignaling() {
      if (vObj.stopped) return;
      fbGet(tid, matchId, "").then(function (node) {
        if (vObj.stopped) return;
        if (!node) {
          statusBadge.textContent = "● WAITING";
          statusBadge.className = "bc-live-dot is-wait";
          vsMount.innerHTML = buildVsScreenHtml(match, getStateFn() || state, "Waiting for admin to scan QR & start camera...");
          return;
        }
        if (node.replay && node.replay.active && node.replay.id && node.replay.id !== vObj.lastReplayId) {
          playInstantReplay(node.replay);
        } else if (vObj.inInstantReplay && (!node.replay || !node.replay.active)) {
          exitInstantReplay();
        }

        if (node.replayUrl && node.status === "ended") {
          showReplay(node.replayUrl);
          if (vObj.pollTimer) clearInterval(vObj.pollTimer);
          return;
        }
        if (node.status !== "live" || !node.sessionId) {
          statusBadge.textContent = "● WAITING";
          statusBadge.className = "bc-live-dot is-wait";
          if (!vObj.connected) {
            vsMount.classList.remove("hidden");
            liveVideo.classList.add("hidden");
            vsMount.innerHTML = buildVsScreenHtml(match, getStateFn() || state, node.status === "ended" ? "Stream ended. Replay will appear once saved." : "Waiting for camera stream to start...");
          }
          return;
        }

        if (vObj.lastSessionId !== node.sessionId) {
          startPeerForSession(node.sessionId);
          return;
        }

        var myNode = node.viewers && node.viewers[viewerId];
        if (!myNode || !vObj.pc) return;

        if (myNode.offer && !vObj.offered) {
          vObj.offered = true;
          vObj.pc.setRemoteDescription(new RTCSessionDescription(myNode.offer))
            .then(function () { return vObj.pc.createAnswer(); })
            .then(function (ans) { return vObj.pc.setLocalDescription(ans).then(function () { return ans; }); })
            .then(function (ans) {
              return fbPatch(tid, matchId, "viewers/" + viewerId, { answer: { type: ans.type, sdp: ans.sdp } });
            }).catch(function () {});
        }

        if (myNode.broadcasterIce && vObj.pc.remoteDescription) {
          Object.keys(myNode.broadcasterIce).forEach(function (k) {
            if (iceAdded[k]) return;
            iceAdded[k] = true;
            var cand = myNode.broadcasterIce[k];
            if (cand) vObj.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(function () {});
          });
        }
      });
    }

    pollSignaling();
    vObj.pollTimer = setInterval(pollSignaling, 1500);
  }

  /* ---------- Admin "Stream Match Live" Modal (QR Code + Replay Link) ---------- */
  function openAdminStreamModal(matchId, getStateFn, saveReplayFn) {
    var state = getStateFn();
    if (!state) return;
    var match = (state.matches || []).find(function (m) { return m.id === matchId; });
    if (!match) return;
    var tid = state.id || "tr_mdl";
    var camUrl = buildBroadcasterUrl(tid, matchId);
    var qrUrl = "https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=" + encodeURIComponent(camUrl);

    var backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.id = "bcAdminStreamModal";
    backdrop.innerHTML =
      '<div class="modal-card" style="max-width:520px;">' +
      '<div class="modal-head"><h3>📹 Stream Match Live — M' + esc(match.matchNo || "") + '</h3><button class="modal-close" id="bcsClose" type="button">✕</button></div>' +
      '<div class="modal-body" style="display:flex;flex-direction:column;gap:14px;align-items:center;text-align:center;">' +
      '<div style="font-size:13px;color:var(--text-secondary);">Scan this <strong>QR code</strong> with any phone camera to open the live broadcaster linked directly to this match &amp; live scorecard!</div>' +
      '<div style="padding:12px;background:#fff;border:1px solid var(--border-light);border-radius:12px;box-shadow:var(--shadow-sm);">' +
      '<img src="' + esc(qrUrl) + '" alt="Stream QR Code" style="width:210px;height:210px;display:block;" />' +
      "</div>" +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">' +
      '<button class="btn btn-primary btn-sm" id="bcsCopyBtn" type="button">📋 Copy Camera Link</button>' +
      '<a class="btn btn-sm" href="' + esc(camUrl) + '" target="_blank" rel="noopener">📱 Open Camera Here</a>' +
      '<button class="btn btn-sm" id="bcsPreviewBtn" type="button">▶ Watch Live Preview</button>' +
      "</div>" +
      '<div style="width:100%;text-align:left;border-top:1px solid var(--border-light);padding-top:12px;">' +
      '<label style="font-size:12px;font-weight:700;display:block;margin-bottom:6px;">↺ Send Instant Replay to All Viewers (1–15s)</label>' +
      '<div style="display:flex;gap:6px;margin-bottom:8px;">' +
      '<button class="btn btn-sm" style="flex:1;" data-admin-rp="5" type="button">5s</button>' +
      '<button class="btn btn-sm" style="flex:1;" data-admin-rp="10" type="button">10s</button>' +
      '<button class="btn btn-sm btn-primary" style="flex:1;" data-admin-rp="15" type="button">15s</button>' +
      "</div>" +
      '<div style="display:flex;align-items:center;gap:8px;">' +
      '<input id="bcsRpSlider" type="range" min="1" max="15" value="10" style="flex:1;" />' +
      '<strong id="bcsRpVal" style="min-width:28px;font-size:13px;">10s</strong>' +
      '<button class="btn btn-warning btn-sm" id="bcsRpSendBtn" type="button">↺ Play Replay</button>' +
      '<button class="btn btn-sm" id="bcsRpStopBtn" type="button">Live</button>' +
      "</div>" +
      '<div id="bcsRpStatus" style="font-size:11px;color:var(--text-muted);margin-top:4px;">Triggers the connected camera phone to replay the exact previous seconds to every viewer, then auto-returns to live.</div>' +
      "</div>" +
      '<div style="width:100%;text-align:left;border-top:1px solid var(--border-light);padding-top:12px;">' +
      '<label style="font-size:12px;font-weight:700;display:block;margin-bottom:4px;">Save Full Match Replay Link (shows "Watch Match" to viewers)</label>' +
      '<div style="display:flex;gap:6px;">' +
      '<input class="form-control" id="bcsReplayUrl" style="flex:1;" placeholder="Paste YouTube / Google Drive / MP4 link..." value="' + esc(match.replayUrl || "") + '" />' +
      '<button class="btn btn-primary btn-sm" id="bcsSaveReplayBtn" type="button">Save</button>' +
      "</div>" +
      '<div style="font-size:11px;color:var(--text-muted);margin-top:4px;">Tip: When the phone taps <strong>Stop &amp; Save</strong>, it downloads the full match video. Upload it to YouTube (Unlisted) or Google Drive and paste the link above!</div>' +
      "</div></div></div>";
    document.body.appendChild(backdrop);

    function close() { if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop); }
    document.getElementById("bcsClose").onclick = close;
    backdrop.onclick = function (e) { if (e.target === backdrop) close(); };
    document.getElementById("bcsCopyBtn").onclick = function () {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(camUrl).then(function () {
          document.getElementById("bcsCopyBtn").textContent = "✓ Link Copied!";
          setTimeout(function () { var b = document.getElementById("bcsCopyBtn"); if (b) b.textContent = "📋 Copy Camera Link"; }, 2000);
        });
      }
    };
    document.getElementById("bcsPreviewBtn").onclick = function () {
      close();
      openViewerModal(matchId, getStateFn);
    };
    document.getElementById("bcsSaveReplayBtn").onclick = function () {
      var val = (document.getElementById("bcsReplayUrl").value || "").trim();
      saveReplayFn(matchId, val);
      fbPatch(tid, matchId, "", { replayUrl: val });
      document.getElementById("bcsSaveReplayBtn").textContent = "✓ Saved";
      setTimeout(function () { var b = document.getElementById("bcsSaveReplayBtn"); if (b) b.textContent = "Save"; }, 1800);
    };

    var bcsSlider = document.getElementById("bcsRpSlider");
    var bcsVal = document.getElementById("bcsRpVal");
    var bcsStatus = document.getElementById("bcsRpStatus");
    function sendReplayCmd(sec) {
      var dur = Math.min(15, Math.max(1, Math.round(Number(sec) || 10)));
      var cmdId = "rc_" + Date.now();
      if (bcsStatus) bcsStatus.textContent = "⏳ Sending " + dur + "s instant replay to camera & viewers...";
      fbPut(tid, matchId, "replayCmd", { id: cmdId, duration: dur, requestedAt: Date.now() }).then(function (ok) {
        if (bcsStatus) {
          bcsStatus.textContent = ok
            ? "✅ " + dur + "s replay triggered! Viewers will auto-return to live after " + dur + "s."
            : "⚠ Could not send replay command — check Cloud Live Sync.";
        }
      });
    }
    if (bcsSlider && bcsVal) {
      bcsSlider.oninput = function () { bcsVal.textContent = bcsSlider.value + "s"; };
    }
    var bcsSend = document.getElementById("bcsRpSendBtn");
    if (bcsSend) bcsSend.onclick = function () { sendReplayCmd(bcsSlider ? bcsSlider.value : 10); };
    var bcsStop = document.getElementById("bcsRpStopBtn");
    if (bcsStop) bcsStop.onclick = function () {
      fbPatch(tid, matchId, "replay", { active: false });
      if (bcsStatus) bcsStatus.textContent = "Switched viewers back to Live.";
    };
    backdrop.querySelectorAll("[data-admin-rp]").forEach(function (btn) {
      btn.onclick = function () { sendReplayCmd(btn.getAttribute("data-admin-rp")); };
    });
  }

  /* ---------- Phone Camera Broadcaster Mode (?stream=1&tid=...&mid=...) ---------- */
  function initBroadcasterIfRequested() {
    var params = new URLSearchParams(window.location.search);
    if (params.get("stream") !== "1") return false;
    var tid = params.get("tid") || "tr_mdl";
    var mid = params.get("mid") || "";
    var cloud = params.get("cloud") || "";
    if (cloud) {
      window.CRIC_CLOUD_SYNC_URL = cloud.replace(/\/+$/, "");
      window.CRIC_CLOUD_URL = window.CRIC_CLOUD_SYNC_URL;
      try { localStorage.setItem("criclive_cloud_url", window.CRIC_CLOUD_SYNC_URL); } catch (e) {}
    }

    var gdriveParam = params.get("gdrive") || "";
    if (gdriveParam) {
      window.CRIC_GDRIVE_UPLOAD_URL = gdriveParam.trim();
      try { localStorage.setItem("criclive_gdrive_url", window.CRIC_GDRIVE_UPLOAD_URL); } catch (e) {}
    }

    document.body.innerHTML =
      '<div class="bc-cam-shell">' +
      '<video id="bcCamRawVideo" autoplay muted playsinline style="position:fixed;width:2px;height:2px;opacity:0.01;pointer-events:none;left:-10px;top:-10px;"></video>' +
      '<canvas id="bcCamCanvas" class="bc-cam-video" width="1280" height="720"></canvas>' +
      '<div class="bc-cam-top">' +
      '<div class="bc-topbar-left"><span class="bc-live-dot is-wait" id="bcCamStatus">● READY</span><span id="bcCamViewerCount" style="font-size:12px;color:#fff;font-weight:700;">0 viewers</span><span id="bcCamResBadge" style="font-size:10.5px;color:#86efac;font-weight:700;">1280×720 HD</span></div>' +
      '<div class="bc-cam-controls">' +
      '<button class="bc-icon-btn" id="bcRotBtn" type="button" title="Rotate 90° if sideways">↻ Rotate</button>' +
      '<button class="bc-icon-btn" id="bcFlipBtn" type="button">🔄 Flip</button>' +
      '<button class="bc-icon-btn" id="bcMuteBtn" type="button">🎤 Mic</button>' +
      '<button class="bc-icon-btn is-start" id="bcGoLiveBtn" type="button">● Go Live</button>' +
      "</div></div>" +
      '<div id="bcOverlayReplayBadge" class="bc-cam-rp-badge hidden">↺ REPLAY ON AIR</div>' +
      '<div id="bcCamOverlay" class="bc-overlay-mount"></div>' +
      '<div id="bcCamDownloadBar" class="bc-download-bar hidden">' +
      '<span id="bcCamUploadStatus">Match recording ready!</span>' +
      '<a id="bcCamDownloadLink" class="btn btn-primary btn-sm" download="criclive-match.webm">⬇ Save Video</a>' +
      "</div></div>";

    var rawVideo = document.getElementById("bcCamRawVideo");
    var camCanvas = document.getElementById("bcCamCanvas");
    var ctx = camCanvas.getContext("2d");
    var statusEl = document.getElementById("bcCamStatus");
    var viewerCountEl = document.getElementById("bcCamViewerCount");
    var goLiveBtn = document.getElementById("bcGoLiveBtn");
    var rpBadge = document.getElementById("bcOverlayReplayBadge");
    var rotBtn = document.getElementById("bcRotBtn");
    var flipBtn = document.getElementById("bcFlipBtn");
    var muteBtn = document.getElementById("bcMuteBtn");
    var overlayEl = document.getElementById("bcCamOverlay");
    var dlBar = document.getElementById("bcCamDownloadBar");
    var dlLink = document.getElementById("bcCamDownloadLink");
    var uploadStatusEl = document.getElementById("bcCamUploadStatus");
    var resBadge = document.getElementById("bcCamResBadge");

    var state = null;
    var facing = "environment";
    var rawStream = null;
    var stream = null; // 1280x720 horizontal canvas stream (+ mic audio) sent to viewers!
    var isLive = false;
    var muted = false;
    var sessionId = null;
    var recorder = null;
    var chunks = [];
    var frameRing = []; // rolling ~18s of { dataUrl, ts } frames (100% iOS/Android/Desktop compatible!)
    var lastFrameCaptureTs = 0;
    var lastHandledCmdId = null;
    var replayCanvasTmp = document.createElement("canvas");
    replayCanvasTmp.width = 480;
    replayCanvasTmp.height = 270;
    var replayCtxTmp = replayCanvasTmp.getContext("2d");
    var replayTimer = null;
    var peers = {};
    var pollTimer = null;
    var cameraBusy = false;
    var userRotation = 0; // 0, 90, 180, 270 degrees (user override)
    var autoRotatedOnce = false;
    var drawRaf = null;

    // Draw EVERY frame onto a fixed 1280x720 horizontal canvas so BOTH phone & viewers
    // ALWAYS receive and see the exact same edge-to-edge horizontal 16:9 picture!
    function drawLoop() {
      drawRaf = requestAnimationFrame(drawLoop);
      if (!rawVideo || rawVideo.readyState < 2 || !rawVideo.videoWidth || !rawVideo.videoHeight) return;

      var vw = rawVideo.videoWidth;
      var vh = rawVideo.videoHeight;
      var cw = 1280;
      var ch = 720;

      // Auto-rotate 90° if phone's Portrait Lock returned a vertical frame
      if (!autoRotatedOnce && vh > vw && userRotation === 0) {
        userRotation = 90;
        autoRotatedOnce = true;
      }

      ctx.save();
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, cw, ch);
      ctx.translate(cw / 2, ch / 2);
      ctx.rotate((userRotation * Math.PI) / 180);

      var rotated = userRotation === 90 || userRotation === 270;
      var effW = rotated ? vh : vw;
      var effH = rotated ? vw : vh;
      // Cover-scale cleanly to fill the full 1280x720 horizontal frame (no black bars!)
      var scale = Math.max(cw / effW, ch / effH);
      var drawW = vw * scale;
      var drawH = vh * scale;
      ctx.drawImage(rawVideo, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();

      // Silently snapshot ~4 fps into the rolling 18-second replay frame buffer (iOS + Android safe!)
      var nowTs = Date.now();
      if (isLive && nowTs - lastFrameCaptureTs >= 250) {
        lastFrameCaptureTs = nowTs;
        try {
          replayCtxTmp.drawImage(camCanvas, 0, 0, replayCanvasTmp.width, replayCanvasTmp.height);
          frameRing.push({ dataUrl: replayCanvasTmp.toDataURL("image/jpeg", 0.52), ts: nowTs });
          while (frameRing.length && nowTs - frameRing[0].ts > 18000) {
            frameRing.shift();
          }
        } catch (e) {}
      }
    }
    drawLoop();

    function updateResBadge() {
      if (!resBadge) return;
      resBadge.textContent = "1280×720 HD" + (userRotation ? " · " + userRotation + "°" : "");
      resBadge.style.color = "#86efac";
    }

    function refreshScoreOverlay() {
      var base = getCloudBaseUrl();
      if (!base) return;
      fetch(base + "/tournaments/" + encodeURIComponent(tid) + ".json")
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (tr) {
          if (!tr) return;
          state = tr;
          var match = (tr.matches || []).find(function (m) { return m.id === mid; });
          if (match) overlayEl.innerHTML = buildScoreOverlayHtml(match, tr);
        }).catch(function () {});
    }

    function openCamera() {
      if (cameraBusy) return Promise.resolve();
      cameraBusy = true;
      if (rawStream) {
        try { rawStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
        rawStream = null;
      }

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        cameraBusy = false;
        statusEl.textContent = "● NO CAMERA";
        resBadge.textContent = "Use HTTPS link";
        return Promise.resolve();
      }

      function done() { cameraBusy = false; }

      return navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true
      })
        .catch(function () { return navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: true }); })
        .catch(function () { return navigator.mediaDevices.getUserMedia({ video: true, audio: false }); })
        .then(function (s) {
          rawStream = s;
          autoRotatedOnce = false;
          rawVideo.srcObject = s;
          rawVideo.muted = true;
          rawVideo.setAttribute("playsinline", "");
          var p = rawVideo.play();
          if (p && p.catch) p.catch(function () {});

          // Build the single unified 1280x720 horizontal MediaStream for WebRTC + Recorder
          var canvasStream = camCanvas.captureStream ? camCanvas.captureStream(30) : s;
          var audioTracks = s.getAudioTracks();
          audioTracks.forEach(function (t) { t.enabled = !muted; });
          var combinedTracks = canvasStream.getVideoTracks().concat(audioTracks);
          stream = new MediaStream(combinedTracks);

          Object.keys(peers).forEach(function (vid) {
            var pc = peers[vid].pc;
            var senders = pc.getSenders();
            stream.getTracks().forEach(function (tr) {
              var found = senders.find(function (sd) { return sd.track && sd.track.kind === tr.kind; });
              if (found && found.replaceTrack) found.replaceTrack(tr).catch(function () {});
            });
          });
          updateResBadge();
          done();
        }, function (err) {
          resBadge.textContent = "Cam err: " + (err && err.name ? err.name : "blocked");
          resBadge.style.color = "#fca5a5";
          done();
        });
    }

    rotBtn.onclick = function () {
      userRotation = (userRotation + 90) % 360;
      autoRotatedOnce = true;
      updateResBadge();
    };

    function handleViewers() {
      if (!isLive || !stream) return;
      fbGet(tid, mid, "viewers").then(function (viewers) {
        if (!viewers) { viewerCountEl.textContent = "0 viewers"; return; }
        var ids = Object.keys(viewers);
        viewerCountEl.textContent = ids.length + " viewer" + (ids.length === 1 ? "" : "s");
        ids.forEach(function (vid) {
          var vNode = viewers[vid];
          if (!vNode || vNode.sessionId !== sessionId) return;
          if (!peers[vid]) {
            var pc = new RTCPeerConnection(ICE_CONFIG);
            peers[vid] = { pc: pc, answered: false, iceSent: 0, iceAdded: {} };
            stream.getTracks().forEach(function (tr) { pc.addTrack(tr, stream); });
            pc.onicecandidate = function (ev) {
              if (ev.candidate) {
                fbPut(tid, mid, "viewers/" + vid + "/broadcasterIce/" + (peers[vid].iceSent++), ev.candidate.toJSON());
              }
            };
            pc.createOffer()
              .then(function (off) { return pc.setLocalDescription(off).then(function () { return off; }); })
              .then(function (off) {
                return fbPatch(tid, mid, "viewers/" + vid, { offer: { type: off.type, sdp: off.sdp } });
              }).catch(function () {});
          }
          var pObj = peers[vid];
          if (vNode.answer && !pObj.answered) {
            pObj.answered = true;
            pObj.pc.setRemoteDescription(new RTCSessionDescription(vNode.answer)).catch(function () {});
          }
          if (vNode.viewerIce && pObj.pc.remoteDescription) {
            Object.keys(vNode.viewerIce).forEach(function (k) {
              if (pObj.iceAdded[k]) return;
              pObj.iceAdded[k] = true;
              pObj.pc.addIceCandidate(new RTCIceCandidate(vNode.viewerIce[k])).catch(function () {});
            });
          }
        });
      });
    }

    function startLive() {
      if (!stream) { openCamera().then(function () { if (stream) startLive(); }); return; }
      sessionId = "s_" + Date.now();
      isLive = true;
      peers = {};
      chunks = [];
      frameRing = [];
      lastFrameCaptureTs = 0;
      dlBar.classList.add("hidden");
      goLiveBtn.textContent = "■ Stop & Save";
      goLiveBtn.className = "bc-icon-btn is-stop";
      statusEl.textContent = "● LIVE";
      statusEl.className = "bc-live-dot is-live";

      try {
        recorder = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus") ? "video/webm;codecs=vp8,opus" : "video/webm" });
        recorder.ondataavailable = function (e) {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = function () {
          if (chunks.length) {
            var blob = new Blob(chunks, { type: "video/webm" });
            var fileName = "criclive-" + mid + "-" + Date.now() + ".webm";
            dlLink.href = URL.createObjectURL(blob);
            dlLink.download = fileName;
            dlBar.classList.remove("hidden");

            var gdriveUrl = getGDriveUploadUrl();
            if (!gdriveUrl) {
              if (uploadStatusEl) uploadStatusEl.textContent = "Recording saved! (Add Google Drive URL in sync-config.js for auto-upload)";
              return;
            }
            if (uploadStatusEl) uploadStatusEl.textContent = "⏳ Uploading to Google Drive...";
            var reader = new FileReader();
            reader.onloadend = function () {
              var dataUrl = String(reader.result || "");
              var commaIdx = dataUrl.indexOf(",");
              var base64Data = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
              fetch(gdriveUrl, {
                method: "POST",
                body: JSON.stringify({
                  fileName: fileName,
                  mimeType: "video/webm",
                  base64Data: base64Data
                })
              })
                .then(function (r) { return r.json(); })
                .then(function (res) {
                  if (res && res.ok && res.url) {
                    if (uploadStatusEl) uploadStatusEl.textContent = "✅ Saved to Google Drive! Viewers can now Watch Match.";
                    // Publish Drive replay link automatically to Firebase!
                    fbPatch(tid, mid, "", { replayUrl: res.url, status: "ended" });
                    var base = getCloudBaseUrl();
                    if (base) {
                      fetch(base + "/tournaments/" + encodeURIComponent(tid) + "/matches.json")
                        .then(function (mr) { return mr.ok ? mr.json() : null; })
                        .then(function (matches) {
                          if (!Array.isArray(matches)) return;
                          var mIdx = matches.findIndex(function (x) { return x && x.id === mid; });
                          if (mIdx !== -1) {
                            fetch(base + "/tournaments/" + encodeURIComponent(tid) + "/matches/" + mIdx + "/replayUrl.json", {
                              method: "PUT",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify(res.url)
                            }).catch(function () {});
                          }
                        }).catch(function () {});
                    }
                  } else {
                    if (uploadStatusEl) uploadStatusEl.textContent = "⚠ Drive upload failed — tap Save Video below";
                  }
                })
                .catch(function () {
                  if (uploadStatusEl) uploadStatusEl.textContent = "⚠ Drive upload error — tap Save Video below";
                });
            };
            reader.readAsDataURL(blob);
          }
        };
        recorder.start(1000);
      } catch (e) {}

      fbPut(tid, mid, "", { status: "live", sessionId: sessionId, startedAt: Date.now() });
      pollTimer = setInterval(handleViewers, 1500);
      if (document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().then(function () {
          if (screen.orientation && screen.orientation.lock) {
            screen.orientation.lock("landscape").catch(function () {});
          }
        }).catch(function () {});
      }
    }

    function stopLive() {
      isLive = false;
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (recorder && recorder.state !== "inactive") { try { recorder.stop(); } catch (e) {} }
      Object.keys(peers).forEach(function (k) { try { peers[k].pc.close(); } catch (e) {} });
      peers = {};
      goLiveBtn.textContent = "● Go Live";
      goLiveBtn.className = "bc-icon-btn is-start";
      statusEl.textContent = "● ENDED";
      statusEl.className = "bc-live-dot is-wait";
      fbPatch(tid, mid, "", { status: "ended", endedAt: Date.now() });
    }

    function publishInstantReplay(durationSec) {
      var sec = Math.min(15, Math.max(1, Math.round(Number(durationSec) || 10)));
      if (!isLive || !frameRing.length) return;
      var cutoff = Date.now() - (sec * 1000);
      var picked = frameRing.filter(function (f) { return f.ts >= cutoff; }).map(function (f) { return f.dataUrl; });
      if (!picked.length) picked = frameRing.slice(-sec * 4).map(function (f) { return f.dataUrl; });

      var rpId = "rp_" + Date.now();
      if (rpBadge) rpBadge.classList.remove("hidden");
      fbPut(tid, mid, "replay", {
        active: true,
        id: rpId,
        duration: sec,
        startedAt: Date.now(),
        frames: picked
      });
      if (replayTimer) clearTimeout(replayTimer);
      replayTimer = setTimeout(function () {
        if (rpBadge) rpBadge.classList.add("hidden");
        fbPatch(tid, mid, "replay", { active: false });
      }, (sec + 2) * 1000);
    }

    // Listen for Instant Replay commands triggered by the Authorised Admin!
    function pollReplayCommands() {
      if (!isLive) return;
      fbGet(tid, mid, "replayCmd").then(function (cmd) {
        if (!cmd || !cmd.id || cmd.id === lastHandledCmdId) return;
        // Ignore stale commands older than 20s
        if (cmd.requestedAt && Date.now() - cmd.requestedAt > 20000) {
          lastHandledCmdId = cmd.id;
          return;
        }
        lastHandledCmdId = cmd.id;
        publishInstantReplay(cmd.duration);
      });
    }
    setInterval(pollReplayCommands, 1200);

    goLiveBtn.onclick = function () { if (isLive) stopLive(); else startLive(); };
    flipBtn.onclick = function () { facing = facing === "environment" ? "user" : "environment"; openCamera(); };
    muteBtn.onclick = function () {
      muted = !muted;
      if (stream) stream.getAudioTracks().forEach(function (t) { t.enabled = !muted; });
      muteBtn.textContent = muted ? "🔇 Muted" : "🎤 Mic On";
    };

    openCamera();
    refreshScoreOverlay();
    setInterval(refreshScoreOverlay, 2500);
    return true;
  }

  function openInstantReplayModal(matchId, getStateFn) {
    var state = getStateFn();
    if (!state) return;
    var match = (state.matches || []).find(function (m) { return m.id === matchId; });
    if (!match) return;
    var tid = state.id || "tr_mdl";

    var backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.id = "bcInstantReplayModal";
    backdrop.innerHTML =
      '<div class="modal-card" style="max-width:420px;">' +
      '<div class="modal-head"><h3>↺ Instant Replay — M' + esc(match.matchNo || "") + '</h3><button class="modal-close" id="irpClose" type="button">✕</button></div>' +
      '<div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">' +
      '<div style="font-size:13px;color:var(--text-secondary);">Choose how many previous seconds to replay to <strong>all live viewers</strong>. Live feed hides during replay and resumes automatically when it finishes.</div>' +
      '<div style="display:flex;gap:8px;">' +
      '<button class="btn btn-sm" style="flex:1;" data-irp-sec="5" type="button">5 sec</button>' +
      '<button class="btn btn-sm" style="flex:1;" data-irp-sec="10" type="button">10 sec</button>' +
      '<button class="btn btn-sm btn-primary" style="flex:1;" data-irp-sec="15" type="button">15 sec</button>' +
      "</div>" +
      '<div style="display:flex;align-items:center;gap:10px;">' +
      '<input id="irpSlider" type="range" min="1" max="15" value="10" style="flex:1;" />' +
      '<strong id="irpVal" style="min-width:34px;font-size:14px;">10s</strong>' +
      "</div>" +
      '<div style="display:flex;gap:8px;">' +
      '<button class="btn btn-warning" style="flex:1;" id="irpPlayBtn" type="button">↺ Play Replay Now</button>' +
      '<button class="btn" id="irpLiveBtn" type="button">Back to Live</button>' +
      "</div>" +
      '<div id="irpStatus" style="font-size:12px;color:var(--text-muted);text-align:center;"></div>' +
      "</div></div>";
    document.body.appendChild(backdrop);

    function close() { if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop); }
    document.getElementById("irpClose").onclick = close;
    backdrop.onclick = function (e) { if (e.target === backdrop) close(); };

    var slider = document.getElementById("irpSlider");
    var valEl = document.getElementById("irpVal");
    var statusEl = document.getElementById("irpStatus");
    if (slider && valEl) slider.oninput = function () { valEl.textContent = slider.value + "s"; };

    function send(sec) {
      var dur = Math.min(15, Math.max(1, Math.round(Number(sec) || 10)));
      if (statusEl) statusEl.textContent = "⏳ Sending " + dur + "s replay to all viewers...";
      fbPut(tid, matchId, "replayCmd", { id: "rc_" + Date.now(), duration: dur, requestedAt: Date.now() }).then(function (ok) {
        if (statusEl) {
          statusEl.textContent = ok
            ? "✅ Playing previous " + dur + "s to all viewers! Auto-returns to Live after " + dur + "s."
            : "⚠ Could not send replay command — check Cloud Live Sync.";
        }
      });
    }

    document.getElementById("irpPlayBtn").onclick = function () { send(slider ? slider.value : 10); };
    document.getElementById("irpLiveBtn").onclick = function () {
      fbPatch(tid, matchId, "replay", { active: false });
      if (statusEl) statusEl.textContent = "Switched all viewers back to Live.";
    };
    backdrop.querySelectorAll("[data-irp-sec]").forEach(function (btn) {
      btn.onclick = function () { send(btn.getAttribute("data-irp-sec")); };
    });
  }

  window.CricStream = {
    openViewerModal: openViewerModal,
    openAdminStreamModal: openAdminStreamModal,
    openInstantReplayModal: openInstantReplayModal,
    initBroadcasterIfRequested: initBroadcasterIfRequested,
    buildScoreOverlayHtml: buildScoreOverlayHtml,
    buildVsScreenHtml: buildVsScreenHtml
  };
})();
