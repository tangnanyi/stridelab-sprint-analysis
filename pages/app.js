(() => {
  const $ = (id) => document.getElementById(id);
  const fileInput = $("videoFile");
  const video = $("video");
  const stage = $("videoStage");
  const canvas = $("overlay");
  const ctx = canvas.getContext("2d");
  const state = {
    objectUrl: null, landmarker: null, frames: [], events: [], fps: 30,
    frame: 0, width: 0, height: 0, points: { a: null, b: null },
    pick: null, pixelsPerMeter: null, busy: false, playCallback: 0,
    exportStream: null, filesetResolver: null, landmarkerClass: null,
  };
  const sides = ["left", "right"];
  const keypoints = [
    "left_shoulder", "right_shoulder", "left_hip", "right_hip",
    "left_knee", "right_knee", "left_ankle", "right_ankle",
    "left_heel", "right_heel", "left_foot_index", "right_foot_index",
  ];
  const landmarkNames = [
    "nose", "left_eye_inner", "left_eye", "left_eye_outer", "right_eye_inner",
    "right_eye", "right_eye_outer", "left_ear", "right_ear", "mouth_left",
    "mouth_right", "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
    "left_wrist", "right_wrist", "left_pinky", "right_pinky", "left_index",
    "right_index", "left_thumb", "right_thumb", "left_hip", "right_hip",
    "left_knee", "right_knee", "left_ankle", "right_ankle", "left_heel",
    "right_heel", "left_foot_index", "right_foot_index",
  ];
  const skeleton = [
    ["left_shoulder", "left_hip"], ["left_hip", "left_knee"],
    ["left_knee", "left_ankle"], ["left_ankle", "left_heel"],
    ["left_heel", "left_foot_index"], ["right_shoulder", "right_hip"],
    ["right_hip", "right_knee"], ["right_knee", "right_ankle"],
    ["right_ankle", "right_heel"], ["right_heel", "right_foot_index"],
  ];

  function toast(message) {
    const node = $("toast");
    node.textContent = message;
    node.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => node.classList.remove("show"), 3000);
  }

  function fail(message) {
    const banner = $("errorBanner");
    banner.textContent = message;
    banner.hidden = false;
    $("analysisBadge").textContent = "需要处理";
    $("analysisBadge").classList.remove("done");
  }

  function setProgress(value, message) {
    $("uploadProgress").style.width = `${Math.max(0, Math.min(100, value))}%`;
    $("uploadProgressText").textContent = message;
  }

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    $("errorBanner").hidden = true;
    state.frames = [];
    state.events = [];
    state.points = { a: null, b: null };
    state.pixelsPerMeter = null;
    state.frame = 0;
    $("pointALabel").textContent = "未选择";
    $("pointBLabel").textContent = "未选择";
    $("calibrationStatus").textContent = "未标定";
    $("scaleNote").textContent = "步长 / 速度需先进行画面标定。";
    $("workspace").hidden = false;
    $("uploadTitle").textContent = file.name;
    $("uploadHint").textContent = `${(file.size / 1048576).toFixed(1)} MB · 文件保留在此设备`;
    $("analysisBadge").textContent = "读取视频";
    $("analysisBadge").classList.remove("done");
    $("timeline").disabled = true;
    $("addEvent").disabled = true;
    $("applyCalibration").disabled = true;
    $("csvExport").disabled = true;
    $("reportExport").disabled = true;
    $("videoExport").disabled = true;
    $("emptyVideo").hidden = false;
    $("emptyVideo").querySelector("span:last-child").textContent = "正在读取视频…";
    setProgress(2, "正在读取本地视频…");
    if (state.objectUrl) URL.revokeObjectURL(state.objectUrl);
    state.objectUrl = URL.createObjectURL(file);
    video.pause();
    video.src = state.objectUrl;
    const videoReady = waitForVideo();
    video.load();

    try {
      await videoReady;
      state.width = video.videoWidth;
      state.height = video.videoHeight;
      canvas.width = state.width;
      canvas.height = state.height;
      stage.style.aspectRatio = `${state.width}/${state.height}`;
      const enteredFps = Number($("analysisFps").value);
      state.fps = enteredFps > 0 ? enteredFps : 30;
      $("analysisFps").value = state.fps;
      const count = Math.max(1, Math.ceil(video.duration * state.fps));
      $("duration").textContent = formatTime(video.duration, false);
      $("timeline").max = count - 1;
      $("analysisBadge").textContent = "加载模型";
      setProgress(2, "准备本地姿态模型…");
      await initializePose();
      await analyzeVideo(count);
    } catch (error) {
      console.error(error);
      const mediaError = video.error;
      if (mediaError?.code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED ||
          mediaError?.code === MediaError.MEDIA_ERR_DECODE) {
        $("emptyVideo").hidden = false;
        $("emptyVideo").querySelector("span:last-child").textContent =
          "浏览器不支持此视频编码；建议转换为 MP4 / H.264";
        fail("视频容器或编码不受当前浏览器支持。iPhone 拍摄的 HEVC/H.265 MOV 常见此问题，请在手机相册导出“最兼容”视频，或转换为 MP4（H.264 + AAC），再重新选择。");
      } else {
        $("emptyVideo").hidden = false;
        $("emptyVideo").querySelector("span:last-child").textContent = "视频无法读取或分析";
        const detail = error.message || String(error);
        fail(`分析无法完成：${detail}。请确认视频格式受支持、视频帧率正确，且当前网络可加载 MediaPipe 姿态模型。`);
      }
    }
  });

  function waitForVideo() {
    return new Promise((resolve, reject) => {
      if (video.readyState >= 2 && Number.isFinite(video.duration)) return resolve();
      const timeout = setTimeout(() => reject(new Error("视频读取超时")), 20000);
      video.addEventListener("loadeddata", () => {
        clearTimeout(timeout);
        $("emptyVideo").hidden = true;
        $("duration").textContent = formatTime(video.duration, false);
        stage.style.aspectRatio = `${video.videoWidth}/${video.videoHeight}`;
        resolve();
      }, { once: true });
      video.addEventListener("error", () => {
        clearTimeout(timeout);
        const code = video.error?.code;
        reject(new Error(code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
          ? "浏览器不支持此视频容器或编码"
          : code === MediaError.MEDIA_ERR_DECODE
            ? "视频解码失败，文件可能损坏或使用了不支持的编码"
            : "无法读取视频文件"));
      }, { once: true });
    });
  }

  async function initializePose() {
    if (state.landmarker) return;
    const moduleUrls = [
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/vision_bundle.mjs",
      "https://unpkg.com/@mediapipe/tasks-vision@0.10.22/vision_bundle.mjs",
    ];
    let vision;
    let lastError;
    for (const url of moduleUrls) {
      try {
        vision = await import(url);
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!vision) {
      throw new Error(`姿态分析组件无法下载。请检查网络后重试（${lastError?.message || "CDN 不可用"}）。视频文件仍只保存在本机。`);
    }
    state.filesetResolver = vision.FilesetResolver;
    state.landmarkerClass = vision.PoseLandmarker;
    const wasmUrls = [
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.22/wasm",
      "https://unpkg.com/@mediapipe/tasks-vision@0.10.22/wasm",
    ];
    let fileset;
    for (const wasmUrl of wasmUrls) {
      try {
        fileset = await state.filesetResolver.forVisionTasks(wasmUrl);
        break;
      } catch (error) {
        lastError = error;
      }
    }
    if (!fileset) {
      throw new Error(`姿态分析运行库无法下载。请检查网络后重试（${lastError?.message || "WASM 不可用"}）。`);
    }
    try {
      state.landmarker = await state.landmarkerClass.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.45,
        minTrackingConfidence: 0.5,
        outputSegmentationMasks: false,
      });
    } catch (error) {
      throw new Error(`姿态模型下载或初始化失败。请更换可访问 Google 模型资源的网络后重试（${error.message || error}）。`);
    }
  }

  async function seekTo(time) {
    const target = Math.min(Math.max(0, time), Math.max(0, video.duration - 0.001));
    if (Math.abs(video.currentTime - target) < 0.0001 && video.readyState >= 2) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return;
    }
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("视频逐帧定位超时")), 8000);
      video.addEventListener("seeked", () => { clearTimeout(timeout); resolve(); }, { once: true });
      video.currentTime = target;
    });
  }

  async function analyzeVideo(count) {
    state.busy = true;
    const previous = Object.fromEntries(keypoints.map((name) => [name, null]));
    for (let index = 0; index < count; index++) {
      const time = Math.min(index / state.fps, Math.max(0, video.duration - 0.001));
      await seekTo(time);
      const detection = state.landmarker.detectForVideo(video, Math.round(time * 1000));
      const points = Object.fromEntries(keypoints.map((name) => [name, null]));
      const landmarks = detection.landmarks?.[0];
      if (landmarks) {
        for (const name of keypoints) {
          const point = landmarks[landmarkNames.indexOf(name)];
          if (!point) continue;
          const confidence = point.visibility ?? point.presence ?? 1;
          if (confidence < 0.45) continue;
          const raw = { x: point.x * state.width, y: point.y * state.height, confidence };
          points[name] = stabilize(previous[name], raw);
        }
      }
      const angles = {};
      for (const side of sides) {
        const hip = points[`${side}_hip`], knee = points[`${side}_knee`], ankle = points[`${side}_ankle`];
        angles[side] = hip && knee && ankle ? kneeAngle(hip, knee, ankle) : null;
      }
      state.frames.push({ frame: index, time_s: time, points, angles });
      Object.assign(previous, points);
      if (index % Math.max(1, Math.round(state.fps / 2)) === 0 || index === count - 1) {
        setProgress(5 + (index + 1) / count * 92, `本地姿态分析 ${index + 1}/${count} 帧`);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    state.busy = false;
    state.events = estimateEvents();
    $("analysisBadge").textContent = "分析完成";
    $("analysisBadge").classList.add("done");
    $("timeline").max = state.frames.length - 1;
    $("timeline").disabled = false;
    $("addEvent").disabled = false;
    $("applyCalibration").disabled = false;
    $("csvExport").disabled = false;
    $("reportExport").disabled = false;
    $("videoExport").disabled = false;
    setProgress(100, `完成 · ${state.frames.length} 帧 · ${state.fps} fps`);
    renderFrame(0);
    updateMetrics();
  }

  function stabilize(previous, current) {
    if (!current) return null;
    if (!previous) return current;
    if (Math.hypot(current.x - previous.x, current.y - previous.y) > Math.max(45, state.width * 0.12)) return null;
    return {
      x: previous.x * 0.35 + current.x * 0.65,
      y: previous.y * 0.35 + current.y * 0.65,
      confidence: current.confidence,
    };
  }

  function kneeAngle(hip, knee, ankle) {
    const ax = hip.x - knee.x, ay = hip.y - knee.y;
    const bx = ankle.x - knee.x, by = ankle.y - knee.y;
    const denom = Math.hypot(ax, ay) * Math.hypot(bx, by);
    if (!denom) return null;
    return Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / denom))) * 180 / Math.PI;
  }

  function estimateEvents() {
    const result = [];
    const minRun = Math.max(2, Math.round(state.fps * 0.04));
    const threshold = Math.max(6, state.height * 0.025);
    for (const side of sides) {
      const positions = state.frames.map((frame) => {
        const valid = ["ankle", "heel", "foot_index"]
          .map((part) => frame.points[`${side}_${part}`])
          .filter((point) => point && point.confidence >= 0.45);
        if (!valid.length) return null;
        return {
          x: valid.reduce((sum, point) => sum + point.x, 0) / valid.length,
          y: valid.reduce((sum, point) => sum + point.y, 0) / valid.length,
        };
      });
      const ys = positions.filter(Boolean).map((point) => point.y).sort((a, b) => a - b);
      if (ys.length < minRun) continue;
      const ground = ys[Math.floor((ys.length - 1) * 0.9)];
      const nearGround = positions.map((point) => point && point.y >= ground - threshold);
      for (let start = 0; start < nearGround.length;) {
        if (!nearGround[start]) { start++; continue; }
        let end = start;
        while (end + 1 < nearGround.length && nearGround[end + 1]) end++;
        if (end - start + 1 >= minRun) {
          result.push({ frame: start, side, kind: "contact", source: "auto", x: positions[start]?.x ?? null });
          if (end + 1 < nearGround.length) {
            result.push({ frame: end + 1, side, kind: "takeoff", source: "auto", x: positions[end]?.x ?? null });
          }
        }
        start = end + 1;
      }
    }
    return result.sort((a, b) => a.frame - b.frame || a.side.localeCompare(b.side) || a.kind.localeCompare(b.kind));
  }

  function renderFrame(index) {
    if (!state.frames.length) return;
    state.frame = Math.max(0, Math.min(state.frames.length - 1, Math.round(index)));
    $("timeline").value = state.frame;
    const frame = state.frames[state.frame];
    $("frameLabel").textContent = `第 ${state.frame + 1} 帧`;
    $("currentTime").textContent = formatTime(frame.time_s);
    $("angleReadout").textContent = `左膝 ${formatAngle(frame.angles.left)}　右膝 ${formatAngle(frame.angles.right)}`;
    $("confidenceWarning").textContent = Object.values(frame.points).filter(Boolean).length < 8
      ? "关键点不完整：可能有遮挡或置信度偏低" : "";
    if (Math.abs(video.currentTime - frame.time_s) > 0.001) video.currentTime = frame.time_s;
    drawOverlay(frame);
    renderEvents();
  }

  const onTimeline = () => renderFrame(Number($("timeline").value));
  $("timeline").addEventListener("input", onTimeline);
  $("prevFrame").addEventListener("click", () => renderFrame(state.frame - 1));
  $("nextFrame").addEventListener("click", () => renderFrame(state.frame + 1));
  video.addEventListener("seeked", () => drawOverlay(state.frames[state.frame]));
  video.addEventListener("timeupdate", () => {
    if (video.paused || !state.frames.length) return;
    const index = Math.round(video.currentTime * state.fps);
    if (index !== state.frame) renderFrame(index);
  });
  video.addEventListener("play", () => {
    $("playPause").textContent = "Ⅱ";
    cancelAnimationFrame(state.playCallback);
    const tick = () => {
      if (video.paused || video.ended) return;
      const index = Math.min(state.frames.length - 1, Math.round(video.currentTime * state.fps));
      if (index !== state.frame) {
        state.frame = index;
        $("timeline").value = index;
        const frame = state.frames[index];
        $("frameLabel").textContent = `第 ${index + 1} 帧`;
        $("currentTime").textContent = formatTime(frame.time_s);
        $("angleReadout").textContent = `左膝 ${formatAngle(frame.angles.left)}　右膝 ${formatAngle(frame.angles.right)}`;
        drawOverlay(frame);
      }
      state.playCallback = requestAnimationFrame(tick);
    };
    state.playCallback = requestAnimationFrame(tick);
  });
  video.addEventListener("pause", () => { $("playPause").textContent = "▶"; cancelAnimationFrame(state.playCallback); });
  $("playPause").addEventListener("click", async () => {
    if (!state.frames.length) return;
    if (video.paused) {
      try { await video.play(); } catch { toast("浏览器无法播放该视频编码。"); }
    } else video.pause();
  });

  function drawOverlay(frame, targetCanvas = canvas, targetCtx = ctx, includeVideo = false) {
    if (!frame || !targetCanvas.width || !targetCanvas.height) return;
    targetCtx.clearRect(0, 0, targetCanvas.width, targetCanvas.height);
    if (includeVideo) targetCtx.drawImage(video, 0, 0, targetCanvas.width, targetCanvas.height);
    targetCtx.lineWidth = Math.max(2, targetCanvas.width / 550);
    targetCtx.lineCap = "round";
    for (const [first, second] of skeleton) {
      const a = frame.points[first], b = frame.points[second];
      if (!a || !b) continue;
      targetCtx.strokeStyle = first.startsWith("left") ? "#56e28a" : "#ffad49";
      targetCtx.beginPath(); targetCtx.moveTo(a.x, a.y); targetCtx.lineTo(b.x, b.y); targetCtx.stroke();
    }
    const size = Math.max(12, targetCanvas.width / 75);
    targetCtx.font = `600 ${size}px sans-serif`;
    for (const [name, point] of Object.entries(frame.points)) {
      if (!point) continue;
      targetCtx.fillStyle = point.confidence >= 0.65 ? "#62ef91" : "#ffc15b";
      targetCtx.beginPath(); targetCtx.arc(point.x, point.y, Math.max(4, targetCanvas.width / 180), 0, Math.PI * 2); targetCtx.fill();
      const side = name.startsWith("left") ? "L" : "R";
      targetCtx.fillText(`${side} ${name.split("_")[1][0].toUpperCase()} ${point.confidence.toFixed(2)}`,
        point.x + size * 0.45, point.y - size * 0.35);
    }
    targetCtx.fillStyle = "#fff"; targetCtx.font = `700 ${size * 1.15}px sans-serif`;
    for (const side of sides) {
      const angle = frame.angles[side], knee = frame.points[`${side}_knee`];
      if (angle != null && knee) targetCtx.fillText(`${side === "left" ? "L" : "R"} knee ${angle.toFixed(0)}°`,
        knee.x + size, knee.y + (side === "left" ? size : size * 1.8));
    }
    state.events.filter((event) => event.frame === frame.frame).forEach((event, index) => {
      targetCtx.fillStyle = "#ffe66a"; targetCtx.fillText(`${event.side.toUpperCase()} ${event.kind.toUpperCase()}`,
        size, size * (2 + index * 1.4));
    });
    for (const [key, color] of [["a", "#ff8c69"], ["b", "#78cfff"]]) {
      const point = state.points[key];
      if (!point) continue;
      targetCtx.strokeStyle = color; targetCtx.lineWidth = Math.max(2, targetCanvas.width / 500);
      targetCtx.beginPath(); targetCtx.arc(point.x, point.y, Math.max(9, targetCanvas.width / 100), 0, Math.PI * 2); targetCtx.stroke();
      targetCtx.fillStyle = color; targetCtx.fillText(key.toUpperCase(), point.x + 10, point.y - 10);
    }
  }

  $("addEvent").addEventListener("click", () => {
    const frame = state.frames[state.frame];
    const side = $("eventSide").value, kind = $("eventKind").value;
    const foot = ["ankle", "heel", "foot_index"].map((part) => frame.points[`${side}_${part}`]).find(Boolean);
    const tolerance = Math.max(1, Math.round(state.fps * 0.1));
    state.events = state.events.filter((event) =>
      !(event.side === side && event.kind === kind && Math.abs(event.frame - state.frame) <= tolerance));
    state.events.push({ frame: state.frame, side, kind, source: "manual", x: foot?.x ?? null });
    state.events.sort((a, b) => a.frame - b.frame || a.side.localeCompare(b.side));
    renderEvents(); drawOverlay(frame); updateMetrics();
  });

  function renderEvents() {
    $("eventCount").textContent = `${state.events.length} 个事件`;
    const list = $("eventList");
    list.replaceChildren();
    if (!state.events.length) {
      const empty = document.createElement("p"); empty.className = "empty-list";
      empty.textContent = "没有识别到事件；可在播放到相应画面时手动添加。"; list.append(empty); return;
    }
    state.events.forEach((event, index) => {
      const row = document.createElement("div"); row.className = "event-row";
      const jump = document.createElement("button"); jump.className = "event-row"; jump.style.gridColumn = "1 / 4";
      jump.innerHTML = `<span class="event-frame">${event.frame + 1} 帧</span><span class="event-time">${formatTime(event.frame / state.fps)}</span><span class="event-side">${event.side === "left" ? "左腿" : "右腿"} · ${event.kind === "contact" ? "触地" : "离地"} <small class="event-source">${event.source === "manual" ? "手动" : "自动"}</small></span>`;
      jump.addEventListener("click", () => renderFrame(event.frame));
      const remove = document.createElement("button"); remove.className = "delete-event"; remove.textContent = "删除";
      remove.addEventListener("click", () => {
        state.events.splice(index, 1); renderEvents(); drawOverlay(state.frames[state.frame]); updateMetrics();
      });
      row.append(jump, remove); list.append(row);
    });
  }

  $("pickA").addEventListener("click", () => pickPoint("a"));
  $("pickB").addEventListener("click", () => pickPoint("b"));
  function pickPoint(key) {
    if (!state.frames.length) return toast("请先完成视频分析");
    state.pick = key; canvas.style.pointerEvents = "auto"; canvas.style.cursor = "crosshair";
    toast(`点击画面选择 ${key.toUpperCase()} 点`);
  }
  canvas.addEventListener("click", (event) => {
    if (!state.pick) return;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.left) * canvas.width / rect.width;
    const y = (event.clientY - rect.top) * canvas.height / rect.height;
    state.points[state.pick] = { x, y };
    $(`point${state.pick.toUpperCase()}Label`).textContent = `x ${x.toFixed(0)} · y ${y.toFixed(0)}`;
    state.pick = null; canvas.style.pointerEvents = "none"; canvas.style.cursor = "default";
    drawOverlay(state.frames[state.frame]);
  });

  $("applyCalibration").addEventListener("click", () => {
    const a = state.points.a, b = state.points.b, meters = Number($("distanceMeters").value);
    if (!a || !b || !(meters > 0)) return toast("请选择 A、B 两点并输入有效的实际距离");
    const pixels = Math.hypot(a.x - b.x, a.y - b.y);
    if (!pixels) return toast("A、B 点不能重合");
    state.pixelsPerMeter = pixels / meters;
    $("calibrationStatus").textContent = `${state.pixelsPerMeter.toFixed(2)} px/m · 二维估计`;
    $("scaleNote").textContent = "已标定；图像透视仍会影响不同位置的比例。";
    updateMetrics(); toast("标定已应用");
  });

  function metrics() {
    const contacts = state.events.filter((event) => event.kind === "contact").sort((a, b) => a.frame - b.frame);
    const takeoffs = state.events.filter((event) => event.kind === "takeoff");
    const flights = takeoffs.map((takeoff) => {
      const landing = contacts.find((contact) => contact.frame > takeoff.frame);
      return landing ? { side: takeoff.side, takeoff: takeoff.frame, landing: landing.frame,
        seconds: (landing.frame - takeoff.frame) / state.fps } : null;
    }).filter(Boolean);
    const steps = contacts.slice(1).map((current, index) => {
      const previous = contacts[index];
      const elapsed = (current.frame - previous.frame) / state.fps;
      const length = state.pixelsPerMeter && current.x != null && previous.x != null
        ? Math.abs(current.x - previous.x) / state.pixelsPerMeter : null;
      return { from: previous.frame, to: current.frame, cadence: 60 / elapsed,
        length, speed: length == null ? null : length / elapsed, delta: null };
    });
    steps.forEach((step, index) => {
      const prior = steps[index - 1]?.speed;
      if (prior != null && step.speed != null) step.delta = step.speed - prior;
    });
    return { flights, steps };
  }

  function updateMetrics() {
    const { flights, steps } = metrics();
    $("flightSummary").textContent = flights.length
      ? `${(flights.reduce((sum, item) => sum + item.seconds, 0) / flights.length).toFixed(3)} s` : "—";
    $("flightSummary").title = flights.map((item) => `${item.side} ${item.seconds.toFixed(3)} 秒`).join("\n");
    const body = $("stepsBody"); body.replaceChildren();
    if (!steps.length) {
      const row = body.insertRow(); const cell = row.insertCell(); cell.colSpan = 5;
      cell.className = "empty-cell"; cell.textContent = "等待连续触地事件"; return;
    }
    for (const step of steps) {
      const row = body.insertRow();
      [ `${step.from + 1}→${step.to + 1}`, step.cadence.toFixed(0),
        step.length == null ? "—" : `${step.length.toFixed(2)}m`,
        step.speed == null ? "—" : step.speed.toFixed(2),
        step.delta == null ? "—" : `${step.delta > 0 ? "+" : ""}${step.delta.toFixed(2)}`,
      ].forEach((value) => { row.insertCell().textContent = value; });
    }
  }

  $("csvExport").addEventListener("click", () => {
    const rows = [["frame", "time_s", "fps", ...keypoints.flatMap((name) =>
      [`${name}_x`, `${name}_y`, `${name}_confidence`]), "left_knee_angle_deg", "right_knee_angle_deg", "events"]];
    for (const frame of state.frames) {
      const eventText = state.events.filter((event) => event.frame === frame.frame)
        .map((event) => `${event.side}_${event.kind}_${event.source}`).join(";");
      const row = [frame.frame, frame.time_s.toFixed(6), state.fps];
      for (const name of keypoints) {
        const p = frame.points[name]; row.push(p?.x.toFixed(2) ?? "", p?.y.toFixed(2) ?? "", p?.confidence.toFixed(3) ?? "");
      }
      row.push(frame.angles.left?.toFixed(2) ?? "", frame.angles.right?.toFixed(2) ?? "", eventText);
      rows.push(row);
    }
    download("sprint_frames.csv", "\ufeff" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n"), "text/csv;charset=utf-8");
  });

  $("reportExport").addEventListener("click", () => {
    const { flights, steps } = metrics();
    const lines = [
      "单机位短跑视频分析报告", `帧率：${state.fps} fps；帧数：${state.frames.length}`,
      `时长：${state.frames.length / state.fps} 秒`,
      "声明：所有空间结果均为单机位二维图像估计，不是精确三维生物力学测量。",
      `标定：${state.pixelsPerMeter ? `${state.pixelsPerMeter.toFixed(3)} px/m` : "未标定（步长 / 速度不可用）"}`,
      "", "离地到下一次任一脚触地的腾空时间（自动估计，应人工复核）：",
      ...(flights.length ? flights.map((f) => `  ${f.side} 帧 ${f.takeoff + 1}→${f.landing + 1}: ${f.seconds.toFixed(3)} s`) : ["  暂无可配对事件"]),
      "", "相邻触地之间的步态估计：",
      ...(steps.length ? steps.map((step, i) => `  第 ${i + 1} 步：步频 ${step.cadence.toFixed(1)} 步/分，步长 ${step.length?.toFixed(3) ?? "未标定"} m，速度 ${step.speed?.toFixed(3) ?? "未标定"} m/s，速度变化 Δv ${step.delta?.toFixed(3) ?? "—"} m/s`) : ["  暂无连续触地事件"]),
      "", "关键点使用置信度过滤和坐标平滑；自动触地/离地根据脚部关键点接近画面最低位置估计。",
      "变量帧率视频按用户设置的平均帧率取样，可能有时间误差。透视、遮挡与镜头移动会影响结果。",
    ];
    download("sprint_report.txt", lines.join("\n"), "text/plain;charset=utf-8");
  });

  $("videoExport").addEventListener("click", exportAnnotatedVideo);
  async function exportAnnotatedVideo() {
    if (!state.frames.length) return;
    if (!window.MediaRecorder || !canvas.captureStream) return toast("此浏览器暂不支持标注视频录制。");
    const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) return toast("此浏览器没有兼容的 WebM 视频编码器。");
    const button = $("videoExport"); button.disabled = true;
    const originalFrame = state.frame;
    const recordingCanvas = document.createElement("canvas");
    recordingCanvas.width = state.width;
    recordingCanvas.height = state.height;
    const recordingContext = recordingCanvas.getContext("2d");
    const stream = recordingCanvas.captureStream(Math.min(state.fps, 30));
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    const finished = new Promise((resolve, reject) => {
      recorder.onstop = resolve;
      recorder.onerror = (event) => reject(event.error || new Error("视频录制失败"));
    });
    try {
      setProgress(0, "录制标注视频中…");
      recorder.start();
      video.pause();
      const outputFps = Math.min(state.fps, 30);
      const stride = Math.max(1, Math.ceil(state.fps / outputFps));
      for (let i = 0; i < state.frames.length; i += stride) {
        await seekTo(state.frames[i].time_s);
        state.frame = i;
        drawOverlay(state.frames[i], recordingCanvas, recordingContext, true);
        $("videoExport").querySelector("small").textContent = `录制 ${i + 1}/${state.frames.length}`;
        setProgress((i + 1) / state.frames.length * 100, `标注视频 ${i + 1}/${state.frames.length} 帧`);
        await new Promise((resolve) => setTimeout(resolve, Math.max(34, 1000 / outputFps)));
      }
      recorder.stop();
      await finished;
      const blob = new Blob(chunks, { type: mimeType });
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = href; a.download = "sprint_annotated.webm"; a.click();
      setTimeout(() => URL.revokeObjectURL(href), 5000);
      toast("标注视频已下载（WebM）");
    } catch (error) {
      if (recorder.state !== "inactive") recorder.stop();
      toast(`视频导出失败：${error.message}`);
    } finally {
      stream.getTracks().forEach((track) => track.stop());
      button.disabled = false;
      button.querySelector("small").textContent = "实时录制骨架与角度";
      setProgress(100, "分析完成");
      renderFrame(originalFrame);
    }
  }

  function download(name, text, type) {
    const blob = new Blob([text], { type });
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = href; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1500);
  }
  function csvCell(value) {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }
  function formatAngle(value) { return value == null ? "—°" : `${value.toFixed(0)}°`; }
  function formatTime(seconds, milliseconds = true) {
    const minute = Math.floor(seconds / 60), second = Math.floor(seconds % 60);
    const base = `${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}`;
    return milliseconds ? `${base}.${String(Math.floor((seconds % 1) * 1000)).padStart(3, "0")}` : base;
  }
})();
