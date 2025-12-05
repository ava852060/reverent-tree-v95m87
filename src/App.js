import React, { useState, useEffect, useRef, useCallback } from "react";
import { initializeApp } from "firebase/app";
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken,
  onAuthStateChanged,
} from "firebase/auth";
import {
  getFirestore,
  doc,
  addDoc,
  onSnapshot,
  collection,
  query,
  orderBy,
  serverTimestamp,
  setDoc,
  runTransaction,
  updateDoc,
} from "firebase/firestore";

// ==========================================
// 👇 請修改這裡 (把你的鑰匙填進去) 👇
// ==========================================

// 1. 填入你的 Gemini API Key (讓 AI 可以說話)
// 去這裡申請: https://aistudio.google.com/app/apikey
const API_KEY = "AIzaSyBcNbVJKYhVd_OeTWYDv0mbMislkg9HPM8";

// 2. 填入你剛剛從 Firebase 黑色畫面複製來的設定
const firebaseConfig = {
  apiKey: "AIzaSyDMX6EAFrrhpnSsSs1PIZO_MX93lMHjHRU",
  authDomain: "english-course-gem.firebaseapp.com",
  projectId: "english-course-gem",
  storageBucket: "english-course-gem.firebasestorage.app",
  messagingSenderId: "369124335358",
  appId: "1:369124335358:web:20258d097b85bb258f0faf",
  measurementId: "G-FG0D1G94YB",
};

const appId = "my-english-app"; // App 名稱，不用改
const initialAuthToken = null; // 不用改

// ==========================================
// 👆 修改結束，下面的程式碼都不要動 👆
// ==========================================

// --- 輔助函數 ---
const generateId = () =>
  Date.now().toString(36) + Math.random().toString(36).substring(2, 9);

const MAX_RETRIES = 3;
const INITIAL_DELAY_MS = 1000;

async function fetchWithRetry(url, options, retries = MAX_RETRIES) {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await fetch(url, options);
      if (!response.ok) {
        if (response.status >= 400 && response.status < 500) {
          throw new Error(`API Client Error: ${response.status}`);
        }
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      return response;
    } catch (error) {
      if (i === retries - 1) throw error;
      const delay = INITIAL_DELAY_MS * Math.pow(2, i) + Math.random() * 500;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

// --- 錯誤邊界元件 ---
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="p-6 bg-red-50 border border-red-200 text-red-800 rounded-xl m-4 shadow-lg font-mono">
          <h2 className="text-xl font-bold mb-2">
            Oops! Something went wrong.
          </h2>
          <p className="mb-4 text-sm">Please refresh the page to try again.</p>
          <div className="bg-white p-3 rounded border border-red-100 text-xs overflow-auto">
            {this.state.error && this.state.error.toString()}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// --- 語音輸入 Hook (穩定手動版) ---
const useSpeechRecognition = (onTranscript) => {
  const [isListening, setIsListening] = useState(false);
  const [recognitionError, setRecognitionError] = useState(null);
  const recognitionRef = useRef(null);
  const finalTranscriptRef = useRef("");

  const onTranscriptRef = useRef(onTranscript);
  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  // 統一停止和清理邏輯 (純手動控制)
  const stopAndSend = useCallback(() => {
    if (recognitionRef.current && isListening) {
      recognitionRef.current.stop();
      // 延遲發送以確保獲取最後的識別結果
      setTimeout(() => {
        if (finalTranscriptRef.current.trim()) {
          // 標記為最終結果 (true)
          onTranscriptRef.current(finalTranscriptRef.current.trim(), true);
        }
        finalTranscriptRef.current = "";
      }, 500);
      setIsListening(false);
    }
  }, [isListening]);

  useEffect(() => {
    if (!("webkitSpeechRecognition" in window)) {
      setRecognitionError("Browser not supported.");
      return;
    }

    const recognition = new window.webkitSpeechRecognition();
    recognition.continuous = true; // 保持開啟直到手動停止
    recognition.interimResults = true; // 啟用即時結果
    recognition.lang = "en-US";

    recognition.onstart = () => {
      setIsListening(true);
      setRecognitionError(null);
      finalTranscriptRef.current = "";
    };

    recognition.onerror = (event) => {
      if (event.error !== "no-speech" && event.error !== "aborted") {
        console.error("Speech error:", event.error);
        setRecognitionError(event.error);
      }
      if (event.error !== "no-speech") {
        setIsListening(false);
      }
    };

    recognition.onend = () => {
      setIsListening(false);
    };

    recognition.onresult = (event) => {
      let interimTranscript = "";
      let currentFinal = "";

      for (let i = event.resultIndex; i < event.results.length; ++i) {
        if (event.results[i].isFinal) {
          currentFinal += event.results[i][0].transcript;
        } else {
          interimTranscript += event.results[i][0].transcript;
        }
      }

      if (currentFinal) {
        finalTranscriptRef.current += currentFinal + " ";
      }

      // 即時回傳顯示 (isFinal = false)
      onTranscriptRef.current(
        finalTranscriptRef.current + interimTranscript,
        false
      );
    };

    recognitionRef.current = recognition;

    return () => {
      if (recognitionRef.current) recognitionRef.current.abort();
    };
  }, []);

  const startListening = useCallback(() => {
    if (recognitionRef.current && !isListening) {
      try {
        finalTranscriptRef.current = "";
        recognitionRef.current.start();
      } catch (e) {
        console.error("Start listening failed:", e);
        setTimeout(() => {
          try {
            recognitionRef.current.start();
          } catch (err) {}
        }, 100);
      }
    }
  }, [isListening]);

  return { isListening, startListening, stopAndSend, recognitionError };
};

// --- App Content Component ---
function AppContent() {
  const [db, setDb] = useState(null);
  const [userId, setUserId] = useState(null);
  const [isAuthReady, setIsAuthReady] = useState(false);

  const [currentInput, setCurrentInput] = useState("");
  const [chatHistory, setChatHistory] = useState([]);
  const [scenario, setScenario] = useState("office");
  const [isLoading, setIsLoading] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);

  const [ttsMode, setTtsMode] = useState("model");
  const [isLoadingTTS, setIsLoadingTTS] = useState(false);
  const [ttsError, setTtsError] = useState(null);
  const ttsAbortControllerRef = useRef(null);

  const [voiceTranscript, setVoiceTranscript] = useState("");
  const messagesEndRef = useRef(null);

  // 自動滾動到底部
  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [chatHistory, scrollToBottom, aiThinking, voiceTranscript]);

  // Firebase Init
  useEffect(() => {
    // 簡單檢查是否有填寫 config
    if (!firebaseConfig.apiKey || firebaseConfig.apiKey.includes("請填入")) {
      console.error("Firebase config is missing!");
      setIsAuthReady(true); // 讓它繼續跑，但會顯示錯誤
      return;
    }

    try {
      const app = initializeApp(firebaseConfig);
      const firestore = getFirestore(app);
      const auth = getAuth(app);
      setDb(firestore);

      const unsubscribe = onAuthStateChanged(auth, async (user) => {
        if (user) {
          setUserId(user.uid);
        } else {
          try {
            const cred = await signInAnonymously(auth);
            setUserId(cred.user.uid);
          } catch (e) {
            console.error("Auth failed:", e);
            setUserId("guest-" + generateId());
          }
        }
        setIsAuthReady(true);
      });
      return () => unsubscribe();
    } catch (error) {
      console.error("Firebase init failed:", error);
      setIsAuthReady(true);
    }
  }, []);

  // Firestore Listener
  useEffect(() => {
    if (!db || !userId) return;

    const q = query(
      collection(db, `artifacts/${appId}/users/${userId}/chat_history`),
      orderBy("timestamp", "asc")
    );

    const unsubscribe = onSnapshot(q, async (snapshot) => {
      if (snapshot.empty) {
        // 歡迎訊息
        const welcomeMsgId = generateId();
        const welcomeMsg = {
          id: welcomeMsgId,
          sender: "model",
          content:
            "Hello! I'm Coach Gem. I'm excited to help you practice English today. How are you doing?",
          translation:
            "你好！我是 Coach Gem。很高興今天能協助你練習英文。你最近好嗎？",
          critique: "",
          timestamp: serverTimestamp(),
          isRevealed: true, // 歡迎訊息預設顯示
        };
        await setDoc(
          doc(
            db,
            `artifacts/${appId}/users/${userId}/chat_history`,
            welcomeMsgId
          ),
          welcomeMsg
        );
        return;
      }

      const history = snapshot.docs.map((doc) => {
        const data = doc.data();
        return {
          id: doc.id,
          sender: data.sender || "unknown",
          content: typeof data.content === "string" ? data.content : "",
          translation:
            typeof data.translation === "string" ? data.translation : "",
          critique: typeof data.critique === "string" ? data.critique : "",
          timestamp: data.timestamp,
          isRevealed: data.isRevealed !== false, // 預設為 true，除非明確為 false
        };
      });
      setChatHistory(history);
      setIsLoading(false);
    });

    return () => unsubscribe();
  }, [db, userId]);

  // TTS Logic
  const speak = useCallback(
    async (text) => {
      if (!text) return;

      if (isLoadingTTS && ttsAbortControllerRef.current) {
        ttsAbortControllerRef.current.abort();
      }

      setIsLoadingTTS(true);
      setTtsError(null);

      if (ttsMode === "browser") {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = "en-US";
        u.onend = () => setIsLoadingTTS(false);
        u.onerror = (e) => {
          console.error("Browser TTS error", e);
          setIsLoadingTTS(false);
        };
        window.speechSynthesis.speak(u);
        return;
      }

      try {
        const controller = new AbortController();
        ttsAbortControllerRef.current = controller;

        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent?key=${API_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text }] }],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: "Kore" } },
                },
              },
            }),
            signal: controller.signal,
          }
        );

        if (!res.ok) throw new Error("TTS API Error");

        const data = await res.json();
        const audioData =
          data.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        const mimeType =
          data.candidates?.[0]?.content?.parts?.[0]?.inlineData?.mimeType;

        if (audioData) {
          const binary = atob(audioData);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++)
            bytes[i] = binary.charCodeAt(i);

          let sampleRate = 24000;
          if (mimeType) {
            const match = mimeType.match(/rate=(\d+)/);
            if (match) sampleRate = parseInt(match[1], 10);
          }

          const wavHeader = new ArrayBuffer(44);
          const view = new DataView(wavHeader);
          const writeString = (o, s) => {
            for (let i = 0; i < s.length; i++)
              view.setUint8(o + i, s.charCodeAt(i));
          };

          writeString(0, "RIFF");
          view.setUint32(4, 36 + bytes.length, true);
          writeString(8, "WAVE");
          writeString(12, "fmt ");
          view.setUint32(16, 16, true);
          view.setUint16(20, 1, true);
          view.setUint16(22, 1, true);
          view.setUint32(24, sampleRate, true);
          view.setUint32(28, sampleRate * 2, true);
          view.setUint16(32, 2, true);
          view.setUint16(34, 16, true);
          writeString(36, "data");
          view.setUint32(40, bytes.length, true);

          const blob = new Blob([wavHeader, bytes], { type: "audio/wav" });
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          audio.onend = () => {
            setIsLoadingTTS(false);
            URL.revokeObjectURL(url);
          };
          audio.onerror = () => {
            setIsLoadingTTS(false);
            URL.revokeObjectURL(url);
            setTtsError("Audio play error");
          };

          const playPromise = audio.play();
          if (playPromise !== undefined) {
            playPromise.catch((error) => {
              console.error("Auto-play prevented:", error);
              setIsLoadingTTS(false);
              setTtsError("Auto-play blocked. Click speaker icon.");
            });
          }
        }
      } catch (e) {
        if (e.name !== "AbortError") {
          console.error("TTS Fetch Error:", e);
          setTtsError("Voice generation failed");
        }
        setIsLoadingTTS(false);
      }
    },
    [isLoadingTTS, ttsMode]
  );

  // Reveal Logic
  const handleRevealMessage = useCallback(
    async (msgId) => {
      if (!db || !userId) return;
      const msgRef = doc(
        db,
        `artifacts/${appId}/users/${userId}/chat_history`,
        msgId
      );
      try {
        await updateDoc(msgRef, { isRevealed: true });
      } catch (e) {
        console.error("Error revealing message:", e);
      }
    },
    [db, userId]
  );

  // Send Message Logic
  const sendMessage = useCallback(
    async (text) => {
      if (!text || typeof text !== "string" || !text.trim() || !db || !userId)
        return;

      const userMsgId = generateId();
      const userRef = doc(
        db,
        `artifacts/${appId}/users/${userId}/chat_history`,
        userMsgId
      );

      await setDoc(userRef, {
        id: userMsgId,
        sender: "user",
        content: text.trim(),
        timestamp: serverTimestamp(),
      });

      setCurrentInput("");
      setAiThinking(true);

      try {
        const historyContext = [
          ...chatHistory,
          { sender: "user", content: text },
        ].slice(-10);
        const apiMessages = historyContext.map((m) => ({
          role: m.sender === "user" ? "user" : "model",
          parts: [{ text: m.content || "" }],
        }));

        const prompt = `
            You are Coach Gem, a warm and encouraging English tutor. Current Scenario: ${scenario}.
            
            Analyze the user's input: "${text}"
            
            Return your response ONLY in this JSON format:
            {
                "english": "Your natural, conversational response in English. Use <<term|Chinese translation>> for 1-2 advanced words. Note: translation must be in Traditional Chinese.",
                "chinese": "Natural Traditional Chinese translation of your response.",
                "critique": "A brief suggestion to improve the user's grammar or vocabulary in Traditional Chinese. Start with '改進建議:'"
            }
            `;

        const res = await fetchWithRetry(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-09-2025:generateContent?key=${API_KEY}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [
                ...apiMessages,
                { role: "user", parts: [{ text: prompt }] },
              ],
              generationConfig: { responseMimeType: "application/json" },
            }),
          }
        );

        const data = await res.json();
        const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";

        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch (e) {
          console.error("JSON Parse Error", e);
          parsed = { english: rawText, chinese: "解析錯誤", critique: "" };
        }

        const aiMsg = {
          id: generateId(),
          sender: "model",
          content: parsed.english || "I didn't catch that.",
          translation: parsed.chinese || "",
          critique: parsed.critique || "",
          timestamp: serverTimestamp(),
          isRevealed: false, // Hide by default for listening practice
        };

        await runTransaction(db, async (t) => {
          t.set(
            doc(
              db,
              `artifacts/${appId}/users/${userId}/chat_history`,
              aiMsg.id
            ),
            aiMsg
          );
          if (aiMsg.critique) {
            t.update(userRef, { critique: aiMsg.critique });
          }
        });

        const cleanText = aiMsg.content.replace(/\<\<.*?\>\>/g, (m) =>
          m.split("|")[0].slice(2)
        );
        setTimeout(() => speak(cleanText), 500); // Auto-speak
      } catch (e) {
        console.error("AI Generation Error:", e);
      } finally {
        setAiThinking(false);
      }
    },
    [db, userId, chatHistory, scenario, speak]
  );

  // Handle Voice Result
  const handleVoiceResult = useCallback(
    (text, isFinal) => {
      if (isFinal) {
        setVoiceTranscript("");
        if (text && text.trim()) {
          sendMessage(text);
        }
      } else {
        setVoiceTranscript(text);
      }
    },
    [sendMessage]
  );

  const { isListening, startListening, stopAndSend, recognitionError } =
    useSpeechRecognition(handleVoiceResult);

  // --- Components ---
  const WordTooltip = ({ en, zh }) => {
    const [show, setShow] = useState(false);
    return (
      <span
        className="relative cursor-pointer bg-amber-100 text-stone-800 px-1.5 rounded-lg hover:bg-amber-200 font-bold mx-0.5 border-b-2 border-amber-200"
        onClick={(e) => {
          e.stopPropagation();
          setShow(!show);
        }}
      >
        {en}
        {show && (
          <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-3 py-2 bg-white border-2 border-stone-200 rounded-2xl shadow-xl text-sm whitespace-nowrap z-20">
            {zh}
            <div className="absolute left-1/2 -bottom-2 -translate-x-1/2 w-3 h-3 bg-white border-b-2 border-r-2 border-stone-200 transform rotate-45"></div>
          </div>
        )}
      </span>
    );
  };

  if (!isAuthReady)
    return (
      <div className="h-screen flex items-center justify-center bg-stone-50 text-stone-500 font-medium">
        載入中...
      </div>
    );

  return (
    <div className="flex flex-col h-screen bg-stone-50 font-sans text-stone-800">
      {/* Header */}
      <div className="p-4 bg-white shadow-sm flex justify-between items-center border-b border-stone-200 z-10 sticky top-0">
        <div className="flex items-center">
          {/* Hand-drawn Chat Bubble Icon */}
          <div className="mr-2 text-amber-600">
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
          </div>
          <h1
            className="text-xl font-bold text-amber-800 tracking-tight"
            style={{
              fontFamily: '"Comic Sans MS", "Chalkboard SE", sans-serif',
            }}
          >
            English Coach Gem
          </h1>
        </div>
        <div className="flex space-x-2">
          <select
            value={scenario}
            onChange={(e) => setScenario(e.target.value)}
            className="text-sm border-2 border-stone-200 rounded-xl p-1.5 bg-white text-stone-600 focus:border-amber-400 outline-none"
          >
            <option value="office">Office</option>
            <option value="casual">Casual</option>
          </select>
          <select
            value={ttsMode}
            onChange={(e) => setTtsMode(e.target.value)}
            className="text-sm border-2 border-stone-200 rounded-xl p-1.5 bg-white text-stone-600 focus:border-amber-400 outline-none"
          >
            <option value="model">AI Voice</option>
            <option value="browser">Browser</option>
          </select>
        </div>
      </div>

      {/* Chat Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {chatHistory.map((msg) => {
          const isUser = msg.sender === "user";
          const isHidden = !isUser && !msg.isRevealed;

          return (
            <div
              key={msg.id}
              className={`flex ${isUser ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`flex items-end max-w-[90%] ${
                  isUser ? "flex-row" : "flex-row-reverse"
                }`}
              >
                {/* Avatars (Hand-drawn) */}
                <div
                  className={`flex-shrink-0 w-8 h-8 flex items-center justify-center mb-1 ${
                    isUser ? "ml-2 text-stone-500" : "mr-2 text-amber-600"
                  }`}
                >
                  {isUser ? (
                    // User: Smiley Face
                    <svg
                      width="28"
                      height="28"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                      <path d="M9 9h.01" />
                      <path d="M15 9h.01" />
                    </svg>
                  ) : (
                    // Coach: Owl
                    <svg
                      width="28"
                      height="28"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <path d="M12 2a3 3 0 0 1 3 3v2a3 3 0 0 1-6 0V5a3 3 0 0 1 3-3z" />
                      <circle cx="9" cy="11" r="2" />
                      <circle cx="15" cy="11" r="2" />
                      <path d="M12 15a2 2 0 0 0 0 2" />
                    </svg>
                  )}
                </div>

                <div
                  className={`p-4 shadow-sm relative min-w-[180px] ${
                    isUser
                      ? "bg-amber-100 text-stone-900 rounded-3xl rounded-br-sm"
                      : "bg-white border-2 border-stone-100 rounded-3xl rounded-bl-sm"
                  }`}
                >
                  {/* Listening First Mode UI */}
                  {isHidden ? (
                    <div className="flex flex-col items-center justify-center py-1 space-y-2">
                      <div className="text-amber-600 animate-pulse flex items-center space-x-2">
                        <svg
                          width="24"
                          height="24"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
                          <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
                        </svg>
                        <span className="font-bold text-lg font-['Comic_Sans_MS']">
                          Listening...
                        </span>
                      </div>
                      <p className="text-xs text-stone-500 text-center">
                        專心聆聽，準備好了嗎？
                      </p>
                      <div className="flex gap-2 w-full mt-2">
                        <button
                          onClick={() =>
                            speak(
                              msg.content.replace(/\<\<.*?\>\>/g, (m) =>
                                m.split("|")[0].slice(2)
                              )
                            )
                          }
                          className="flex-1 p-2 bg-stone-100 text-stone-600 rounded-xl hover:bg-stone-200 transition-colors flex items-center justify-center"
                          title="重聽一次"
                        >
                          <svg
                            width="20"
                            height="20"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                            <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                          </svg>
                        </button>
                        <button
                          onClick={() => handleRevealMessage(msg.id)}
                          className="flex-1 p-2 bg-green-100 text-green-700 border-2 border-green-200 rounded-xl hover:bg-green-200 transition-colors flex items-center justify-center font-bold text-sm"
                        >
                          👀 看答案
                        </button>
                      </div>
                    </div>
                  ) : (
                    /* Revealed Content */
                    <>
                      <div className="mb-1 text-[15px] leading-relaxed">
                        {isUser
                          ? msg.content
                          : msg.content
                              .split(/(\<\<.*?\>\>)/)
                              .map((part, i) => {
                                const m = part.match(/\<\<(.*?)\|(.*?)\>\>/);
                                return m ? (
                                  <WordTooltip key={i} en={m[1]} zh={m[2]} />
                                ) : (
                                  <span key={i}>{part}</span>
                                );
                              })}
                      </div>

                      {!isUser && msg.translation && (
                        <div className="mt-3 pt-2 border-t-2 border-dashed border-stone-100 text-sm text-stone-500 flex justify-between items-start">
                          <span className="mr-2">{msg.translation}</span>
                          <button
                            onClick={() =>
                              speak(
                                msg.content.replace(/\<\<.*?\>\>/g, (m) =>
                                  m.split("|")[0].slice(2)
                                )
                              )
                            }
                            className={`p-1 rounded-full hover:bg-stone-100 ${
                              isLoadingTTS
                                ? "text-amber-500 animate-pulse"
                                : "text-stone-400 hover:text-amber-600"
                            }`}
                          >
                            <svg
                              width="20"
                              height="20"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            >
                              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                            </svg>
                          </button>
                        </div>
                      )}

                      {isUser && msg.critique && (
                        <div className="mt-2 pt-2 border-t-2 border-dashed border-amber-200 text-sm text-amber-800">
                          <span className="font-bold mr-1">💡 Suggestion:</span>{" "}
                          {msg.critique}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}
        {aiThinking && (
          <div className="flex justify-start px-12">
            <div className="bg-white border-2 border-stone-100 p-3 rounded-3xl rounded-bl-sm shadow-sm flex items-center space-x-1">
              <div className="w-2 h-2 bg-stone-400 rounded-full animate-bounce"></div>
              <div className="w-2 h-2 bg-stone-400 rounded-full animate-bounce delay-100"></div>
              <div className="w-2 h-2 bg-stone-400 rounded-full animate-bounce delay-200"></div>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Controls */}
      <div className="p-4 bg-white border-t border-stone-200 flex items-center gap-3 shadow-[0_-4px_6px_-1px_rgba(0,0,0,0.05)]">
        {/* Microphone Button (Left Side) */}
        <button
          onClick={isListening ? stopAndSend : startListening}
          className={`p-4 rounded-full shadow-lg transition-all duration-200 transform active:scale-95 flex-shrink-0 border-2 
                        ${
                          isListening
                            ? "bg-white border-red-500 text-red-500 animate-pulse"
                            : "bg-amber-800 border-amber-800 text-white hover:bg-amber-900 hover:border-amber-900"
                        }`}
          disabled={aiThinking}
          title={isListening ? "點擊停止錄音" : "點擊開始錄音"}
        >
          {isListening ? (
            // Stop Icon
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="currentColor"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="6" y="6" width="12" height="12" rx="2" />
            </svg>
          ) : (
            // Mic Icon
            <svg
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 1a4 4 0 0 0-4 4v7a4 4 0 0 0 8 0V5a4 4 0 0 0-4-4z" />
              <path d="M19 11v1a7 7 0 0 1-14 0v-1" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
          )}
        </button>

        <div className="flex-1 relative">
          <input
            className="w-full p-4 bg-stone-50 border-2 border-stone-200 rounded-3xl focus:border-amber-400 focus:bg-white outline-none transition-all pl-5 pr-12 text-stone-700 font-medium"
            placeholder={
              isListening
                ? voiceTranscript || "Listening..."
                : "Type a message..."
            }
            value={isListening ? "" : currentInput}
            onChange={(e) => setCurrentInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && sendMessage(currentInput)}
            disabled={isListening || aiThinking}
          />
          <button
            onClick={() => sendMessage(currentInput)}
            disabled={!currentInput.trim() || aiThinking || isListening}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-2 bg-amber-100 text-amber-800 rounded-full hover:bg-amber-200 disabled:opacity-50 disabled:bg-transparent disabled:text-stone-300 transition-colors"
          >
            {/* Send Icon */}
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="22" y1="2" x2="11" y2="13" />
              <polygon points="22 2 15 22 11 13 2 9 22 2" />
            </svg>
          </button>
        </div>
      </div>

      {recognitionError && (
        <div className="bg-red-50 text-red-600 text-xs py-2 text-center border-t border-red-100">
          Microphone access needed: {recognitionError}
        </div>
      )}
      {ttsError && (
        <div className="bg-yellow-50 text-amber-600 text-xs py-2 text-center border-t border-yellow-100">
          {ttsError}
        </div>
      )}
    </div>
  );
}

// --- Root Component ---
export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
