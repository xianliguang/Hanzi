(() => {
  const DATA_BASE = "https://cdn.jsdelivr.net/npm/hanzi-writer-data@2.0.1";
  const DEFAULT_CHARACTER = "永";
  const HAN_CHARACTER = /\p{Script=Han}/u;

  const elements = {
    form: document.querySelector("#characterForm"),
    input: document.querySelector("#characterInput"),
    submit: document.querySelector("#characterSubmit"),
    message: document.querySelector("#inputMessage"),
    currentCharacter: document.querySelector("#currentCharacter"),
    strokeCount: document.querySelector("#strokeCount"),
    strokeProgress: document.querySelector("#strokeProgress"),
    sequenceCount: document.querySelector("#sequenceCount"),
    sequence: document.querySelector("#strokeSequence"),
    writerTarget: document.querySelector("#writerTarget"),
    writerLoading: document.querySelector("#writerLoading"),
    previous: document.querySelector("#previousStrokeButton"),
    play: document.querySelector("#strokePlayButton"),
    next: document.querySelector("#nextStrokeButton"),
    replay: document.querySelector("#replayStrokeButton"),
    speed: document.querySelector("#strokeSpeed"),
    speedValue: document.querySelector("#strokeSpeedValue"),
  };

  const state = {
    character: null,
    data: null,
    writer: null,
    currentStroke: 0,
    speed: Number(elements.speed.value),
    playback: "idle",
    requestId: 0,
    animationId: 0,
    abortController: null,
  };

  function extractFirstHanCharacter(value) {
    return Array.from(value.trim()).find((character) => HAN_CHARACTER.test(character)) ?? null;
  }

  function setMessage(message, type = "") {
    elements.message.textContent = message;
    elements.message.dataset.type = type;
  }

  function setLoading(isLoading) {
    elements.writerLoading.hidden = !isLoading;
    elements.submit.disabled = isLoading;
    elements.input.setAttribute("aria-busy", String(isLoading));
  }

  function refreshIcons() {
    if (window.lucide) {
      window.lucide.createIcons({
        attrs: {
          "stroke-width": 1.8,
        },
      });
    }
  }

  function updatePlaybackUi() {
    const hasData = Boolean(state.writer && state.data);
    const isPlaying = state.playback === "playing";
    const isPaused = state.playback === "paused";

    elements.previous.disabled = !hasData;
    elements.next.disabled = !hasData;
    elements.play.disabled = !hasData;
    elements.replay.disabled = !hasData;

    const playIcon = elements.play.querySelector(".play-state-icon");
    const pauseIcon = elements.play.querySelector(".pause-state-icon");
    playIcon?.classList.toggle("is-hidden", isPlaying);
    pauseIcon?.classList.toggle("is-hidden", !isPlaying);

    const label = isPlaying ? "暂停笔顺动画" : isPaused ? "继续笔顺动画" : "播放笔顺动画";
    elements.play.setAttribute("aria-label", label);
    elements.play.title = label.replace("笔顺动画", "");
  }

  function updateProgress() {
    const total = state.data?.strokes.length ?? 0;
    elements.strokeProgress.textContent = `${state.currentStroke} / ${total}`;

    elements.sequence.querySelectorAll(".stroke-card").forEach((card, index) => {
      const strokeNumber = index + 1;
      card.classList.toggle("is-active", strokeNumber === state.currentStroke);
      card.classList.toggle("is-complete", strokeNumber < state.currentStroke);
      card.setAttribute("aria-current", strokeNumber === state.currentStroke ? "step" : "false");
    });
  }

  function createStrokeSvg(strokes, activeIndex) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 1024 1024");
    svg.setAttribute("aria-hidden", "true");

    const group = document.createElementNS(namespace, "g");
    group.setAttribute("transform", "scale(1, -1) translate(0, -900)");

    strokes.forEach((pathData, index) => {
      const path = document.createElementNS(namespace, "path");
      path.setAttribute("d", pathData);
      path.setAttribute("fill", index === activeIndex ? "#b43c32" : "#cbd1cd");
      path.setAttribute("opacity", index === activeIndex ? "1" : "0.26");
      group.append(path);
    });

    svg.append(group);
    return svg;
  }

  function renderStrokeSequence() {
    elements.sequence.replaceChildren();

    state.data.strokes.forEach((stroke, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "stroke-card";
      button.setAttribute("aria-label", `播放第 ${index + 1} 笔`);

      const number = document.createElement("span");
      number.className = "stroke-number";
      number.textContent = String(index + 1);

      const preview = document.createElement("span");
      preview.className = "stroke-preview";
      preview.append(createStrokeSvg(state.data.strokes, index));

      button.append(number, preview);
      button.addEventListener("click", () => playSingleStroke(index));
      elements.sequence.append(button);
    });

    elements.sequenceCount.textContent = `${state.data.strokes.length} 笔`;
    updateProgress();
  }

  async function fetchCharacterData(character, signal) {
    const url = `${DATA_BASE}/${encodeURIComponent(character)}.json`;
    const response = await fetch(url, { signal });

    if (!response.ok) {
      const error = new Error(response.status === 404 ? "unsupported" : "network");
      error.kind = response.status === 404 ? "unsupported" : "network";
      throw error;
    }

    return response.json();
  }

  function createWriter(character, data) {
    const nextTarget = document.createElement("div");
    nextTarget.className = "writer-canvas";

    const writer = window.HanziWriter.create(nextTarget, character, {
      width: 560,
      height: 560,
      padding: 42,
      showOutline: true,
      showCharacter: false,
      strokeAnimationSpeed: state.speed,
      strokeFadeDuration: 0,
      delayBetweenStrokes: 180,
      strokeColor: "#202326",
      outlineColor: "#d5d9d5",
      charDataLoader: (_char, onLoad) => {
        onLoad(data);
        return data;
      },
    });

    const svg = nextTarget.querySelector("svg");
    if (svg) {
      svg.setAttribute("viewBox", "0 0 560 560");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    }

    return { writer, nextTarget };
  }

  async function showThrough(strokeCount) {
    if (!state.writer || !state.data) {
      return;
    }

    const total = state.data.strokes.length;
    if (strokeCount <= 0) {
      await state.writer.hideCharacter({ duration: 0 });
      return;
    }

    if (strokeCount >= total) {
      await state.writer.showCharacter({ duration: 0 });
      return;
    }

    await state.writer.quiz({
      quizStartStrokeNum: strokeCount,
      showHintAfterMisses: false,
      highlightOnComplete: false,
    });
    state.writer.cancelQuiz();
  }

  function cancelCurrentAnimation() {
    state.animationId += 1;
    if (state.writer) {
      state.writer.cancelQuiz();
      state.writer.hideCharacter({ duration: 0 }).catch(() => {});
    }
    state.playback = "idle";
    updatePlaybackUi();
  }

  async function playSequence(startIndex = 0) {
    if (!state.writer || !state.data) {
      return;
    }

    const animationId = ++state.animationId;
    const total = state.data.strokes.length;
    const firstStroke = Math.max(0, Math.min(startIndex, total - 1));

    state.writer._options.strokeAnimationSpeed = state.speed;
    state.playback = "playing";
    await showThrough(firstStroke);
    state.currentStroke = firstStroke;
    updateProgress();
    updatePlaybackUi();

    for (let index = firstStroke; index < total; index += 1) {
      if (animationId !== state.animationId) {
        return;
      }

      state.currentStroke = index + 1;
      updateProgress();
      await state.writer.animateStroke(index);
    }

    if (animationId !== state.animationId) {
      return;
    }

    state.playback = "complete";
    state.currentStroke = total;
    updateProgress();
    updatePlaybackUi();
  }

  async function playSingleStroke(index) {
    if (!state.writer || !state.data) {
      return;
    }

    const targetIndex = Math.max(0, Math.min(index, state.data.strokes.length - 1));
    const animationId = ++state.animationId;
    state.writer._options.strokeAnimationSpeed = state.speed;
    state.playback = "playing";
    await showThrough(targetIndex);

    if (animationId !== state.animationId) {
      return;
    }

    state.currentStroke = targetIndex + 1;
    updateProgress();
    updatePlaybackUi();
    await state.writer.animateStroke(targetIndex);

    if (animationId !== state.animationId) {
      return;
    }

    state.playback = "idle";
    updatePlaybackUi();
  }

  async function loadCharacter(character, message = "") {
    if (!window.HanziWriter) {
      setMessage("笔顺组件加载失败，请检查网络后刷新页面。", "error");
      setLoading(false);
      return;
    }

    const requestId = ++state.requestId;
    state.abortController?.abort();
    state.abortController = new AbortController();
    setLoading(true);
    setMessage(message);

    try {
      const data = await fetchCharacterData(character, state.abortController.signal);
      if (requestId !== state.requestId) {
        return;
      }

      const { writer, nextTarget } = createWriter(character, data);
      await writer.getCharacterData();
      if (requestId !== state.requestId) {
        return;
      }

      cancelCurrentAnimation();
      elements.writerTarget.replaceChildren(nextTarget);
      state.character = character;
      state.data = data;
      state.writer = writer;
      state.currentStroke = 0;
      state.playback = "idle";

      elements.input.value = character;
      elements.currentCharacter.textContent = character;
      elements.strokeCount.textContent = `共 ${data.strokes.length} 笔`;
      renderStrokeSequence();
      updatePlaybackUi();
      setLoading(false);

      requestAnimationFrame(() => playSequence(0));
    } catch (error) {
      if (error.name === "AbortError" || requestId !== state.requestId) {
        return;
      }

      setLoading(false);
      if (error.kind === "unsupported") {
        setMessage(`暂未收录“${character}”的标准笔顺，请换一个常用汉字。`, "error");
      } else {
        setMessage("笔顺数据加载失败，请检查网络后重试。上一个汉字仍可继续查看。", "error");
      }
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    const character = extractFirstHanCharacter(elements.input.value);

    if (!character) {
      setMessage("请输入至少一个汉字。", "error");
      elements.input.focus();
      return;
    }

    const hanCharacters = Array.from(elements.input.value).filter((item) => HAN_CHARACTER.test(item));
    const message = hanCharacters.length > 1 ? `已取第一个汉字“${character}”进行演示。` : "";
    loadCharacter(character, message);
  }

  elements.form.addEventListener("submit", handleSubmit);
  elements.input.addEventListener("input", () => {
    if (elements.message.dataset.type === "error") {
      setMessage("");
    }
  });

  elements.play.addEventListener("click", async () => {
    if (!state.writer || !state.data) {
      return;
    }

    if (state.playback === "playing") {
      await state.writer.pauseAnimation();
      state.playback = "paused";
      updatePlaybackUi();
      return;
    }

    if (state.playback === "paused") {
      await state.writer.resumeAnimation();
      state.playback = "playing";
      updatePlaybackUi();
      return;
    }

    const startIndex = state.currentStroke >= state.data.strokes.length ? 0 : state.currentStroke;
    playSequence(startIndex);
  });

  elements.replay.addEventListener("click", () => playSequence(0));
  elements.previous.addEventListener("click", () => {
    const targetIndex = Math.max(0, state.currentStroke - 2);
    playSingleStroke(targetIndex);
  });
  elements.next.addEventListener("click", () => {
    const targetIndex = Math.min((state.data?.strokes.length ?? 1) - 1, state.currentStroke);
    playSingleStroke(targetIndex);
  });

  elements.speed.addEventListener("input", () => {
    state.speed = Number(elements.speed.value);
    elements.speedValue.value = `${state.speed}x`;
    elements.speedValue.textContent = elements.speedValue.value;
    if (state.writer) {
      state.writer._options.strokeAnimationSpeed = state.speed;
    }
  });

  refreshIcons();
  loadCharacter(DEFAULT_CHARACTER);
})();
