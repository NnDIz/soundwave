
// ==================================================
// SoundWave
// ==================================================


// ==================================================
// INDEXEDDB
// ==================================================

let db = null;
let dbReadyPromise = null;

const SOUNDWAVE_DB_NAME = "SoundWaveDB";
const SOUNDWAVE_DB_VERSION = 3;

function getIndexedDBError(error, fallback = "Неизвестная ошибка IndexedDB.") {
    if (error instanceof Error) return error;
    if (error && typeof error === "object") {
        const name = error.name || error.code || "IndexedDBError";
        const message = error.message || fallback;
        const normalized = new Error(message);
        normalized.name = name;
        normalized.cause = error;
        return normalized;
    }
    const normalized = new Error(fallback);
    normalized.name = "IndexedDBError";
    return normalized;
}

function openSoundWaveDatabase() {
    return new Promise((resolve, reject) => {
        let request;
        try {
            if (!("indexedDB" in window)) {
                throw new Error("Этот браузер не поддерживает локальную базу данных IndexedDB.");
            }
            request = indexedDB.open(SOUNDWAVE_DB_NAME, SOUNDWAVE_DB_VERSION);
        } catch (error) {
            reject(getIndexedDBError(error, "Не удалось открыть локальную библиотеку."));
            return;
        }

        request.onupgradeneeded = event => {
            const database = event.target.result;
            try {
                if (!database.objectStoreNames.contains("tracks")) {
                    database.createObjectStore("tracks", { keyPath: "id", autoIncrement: true });
                }
                if (!database.objectStoreNames.contains("settings")) {
                    database.createObjectStore("settings", { keyPath: "key" });
                }
            } catch (error) {
                console.error("SoundWave: ошибка обновления структуры базы данных:", error);
                try { event.target.transaction.abort(); } catch (_) {}
            }
        };

        request.onblocked = () => {
            console.warn("SoundWave: обновление базы заблокировано другой открытой вкладкой. Закрой другие вкладки SoundWave.");
        };

        request.onerror = () => {
            reject(getIndexedDBError(request.error, "Не удалось открыть локальную библиотеку."));
        };

        request.onsuccess = () => {
            const connection = request.result;
            db = connection;

            connection.onversionchange = () => {
                console.warn("SoundWave: база обновляется в другой вкладке. Соединение закрыто для защиты данных.");
                connection.close();
                if (db === connection) db = null;
                dbReadyPromise = null;
            };

            connection.onclose = () => {
                if (db === connection) {
                    db = null;
                    dbReadyPromise = null;
                }
            };

            resolve(connection);
        };
    });
}

function getSoundWaveDatabase() {
    if (db) return Promise.resolve(db);
    if (!dbReadyPromise) {
        dbReadyPromise = openSoundWaveDatabase().catch(error => {
            dbReadyPromise = null;
            throw error;
        });
    }
    return dbReadyPromise;
}

function runSoundWaveWrite(storeName, queueOperation, context = "сохранение данных") {
    return getSoundWaveDatabase().then(database => new Promise((resolve, reject) => {
        let transaction;
        let request = null;
        let operationError = null;

        try {
            transaction = database.transaction(storeName, "readwrite");
            const store = transaction.objectStore(storeName);

            transaction.oncomplete = () => resolve(request ? request.result : undefined);
            transaction.onerror = event => {
                operationError = operationError || event.target?.error || transaction.error;
            };
            transaction.onabort = () => reject(
                getIndexedDBError(
                    operationError || transaction.error,
                    `Браузер прервал операцию: ${context}.`
                )
            );

            request = queueOperation(store);
            if (request) {
                request.onerror = () => {
                    operationError = request.error || new Error(`IndexedDB отклонила операцию: ${context}.`);
                };
            }
        } catch (error) {
            try { transaction?.abort(); } catch (_) {}
            reject(getIndexedDBError(error, `Не удалось выполнить операцию: ${context}.`));
        }
    }));
}

function getDatabaseErrorMessage(error, context = "операции") {
    const normalized = getIndexedDBError(error);
    const name = normalized.name || "UnknownError";
    const messages = {
        QuotaExceededError: "В хранилище Safari закончилось место. Музыка не удалена; освободи место на устройстве или экспортируй резервную копию и повтори операцию.",
        DataCloneError: "Браузер не смог безопасно сохранить данные файла. Исходная запись не должна быть изменена.",
        TransactionInactiveError: "Браузер успел закрыть операцию сохранения. Повтори действие.",
        InvalidStateError: "Локальное хранилище временно недоступно. Перезагрузи страницу и повтори действие.",
        AbortError: "Браузер прервал сохранение. Проверь свободное место и повтори действие.",
        NotFoundError: "Запись не найдена в локальной библиотеке. Обнови список треков.",
        SecurityError: "Браузер запретил доступ к локальному хранилищу. Проверь настройки приватности Safari."
    };
    return messages[name] || `Не удалось выполнить ${context} (код: ${name}). Подробности доступны в журнале ошибок браузера.`;
}

dbReadyPromise = getSoundWaveDatabase();
dbReadyPromise.then(() => {
    loadTracks();
    loadArtists();
    loadSettings();
}).catch(error => {
    console.error("SoundWave: не удалось инициализировать IndexedDB:", error);
    const status = document.querySelector("#metadata-assist-status");
    if (status) status.textContent = getDatabaseErrorMessage(error, "открытие библиотеки");
});


// ==================================================
// ПЛЕЕР — СОСТОЯНИЕ
// ==================================================

let currentAudio = null;

let currentTrack = null;

let currentAudioUrl = null;


// ==================================================
// РЕЖИМЫ ВОСПРОИЗВЕДЕНИЯ
// ==================================================

let isShuffle = false;

let isRepeat = false;


// ==================================================
// ИСТОРИЯ SHUFFLE
// ==================================================

let shuffleHistory = [];

let shuffleHistoryIndex = -1;


// ==================================================
// DOM — ПЛЕЕР
// ==================================================

const playerCover =
    document.querySelector(
        "#player-cover"
    );

const playerTitle =
    document.querySelector(
        "#player-title"
    );

const playerArtist =
    document.querySelector(
        "#player-artist"
    );


const activeTrackCover =
    document.querySelector(
        "#active-track-cover"
    );

const activeTrackArtist =
    document.querySelector(
        "#active-track-artist"
    );

const activeTrackTitle =
    document.querySelector(
        "#active-track-title"
    );

const activeTrackDetails =
    document.querySelector(
        "#active-track-details"
    );

const activeTrackPlay =
    document.querySelector(
        "#active-track-play"
    );

const activeTrackProgress =
    document.querySelector(
        "#active-track-progress"
    );

const activeTrackCurrentTime =
    document.querySelector(
        "#active-track-current-time"
    );

const activeTrackDuration =
    document.querySelector(
        "#active-track-duration"
    );

const activeTrackVolume =
    document.querySelector(
        "#active-track-volume"
    );


const playerPlay =
    document.querySelector(
        "#player-play"
    );

const playerProgress =
    document.querySelector(
        "#player-progress"
    );

const playerCurrentTime =
    document.querySelector(
        "#player-current-time"
    );

const playerDuration =
    document.querySelector(
        "#player-duration"
    );

const playerVolume =
    document.querySelector(
        "#player-volume"
    );


const playerPrev =
    document.querySelector(
        "#player-prev"
    );

const playerNext =
    document.querySelector(
        "#player-next"
    );

const playerShuffle =
    document.querySelector(
        "#player-shuffle"
    );

const playerRepeat =
    document.querySelector(
        "#player-repeat"
    );


// ==================================================
// ПОИСК
// ==================================================

const searchForm =
    document.querySelector(
        ".search-engine"
    );

const searchInput =
    document.querySelector(
        ".search-input"
    );

const searchResults =
    document.querySelector(
        ".search-results"
    );


// ==================================================
// СОХРАНЕНИЕ НАСТРОЕК
// ==================================================

function saveSetting(key, value) {
    return runSoundWaveWrite(
        "settings",
        store => store.put({ key, value }),
        `сохранение настройки «${key}»`
    ).catch(error => {
        console.error("SoundWave: не удалось сохранить настройку:", error);
    });
}


// ==================================================
// ЗАГРУЗКА НАСТРОЕК
// ==================================================

function loadSettings() {

    const transaction =
        db.transaction(
            "settings",
            "readonly"
        );

    const store =
        transaction.objectStore(
            "settings"
        );


    // ==========================================
    // SHUFFLE
    // ==========================================

    store.get("shuffle").onsuccess =
        function(event) {

            const setting =
                event.target.result;

            if (setting) {

                isShuffle =
                    setting.value;
            }

            updatePlayerModes();
        };


    // ==========================================
    // REPEAT
    // ==========================================

    store.get("repeat").onsuccess =
        function(event) {

            const setting =
                event.target.result;

            if (setting) {

                isRepeat =
                    setting.value;
            }

            updatePlayerModes();
        };


    // ==========================================
    // ГРОМКОСТЬ
    // ==========================================

    store.get("volume").onsuccess =
        function(event) {

            const setting =
                event.target.result;


            if (setting) {

                const volume =
                    Number(
                        setting.value
                    );


                playerVolume.value =
                    volume;


                activeTrackVolume.value =
                    volume;


                if (currentAudio) {

                    currentAudio.volume =
                        volume;
                }
            }
        };
}


// ==================================================
// ОБНОВЛЕНИЕ КНОПОК РЕЖИМОВ
// ==================================================

function updatePlayerModes() {

    if (playerShuffle) {

        playerShuffle.classList.toggle(
            "active",
            isShuffle
        );
    }


    if (playerRepeat) {

        playerRepeat.classList.toggle(
            "active",
            isRepeat
        );
    }
}


// ==================================================
// ОБНОВЛЕНИЕ АКТИВНОГО ТРЕКА
// ==================================================

function updateActiveTrack(track) {

    if (!track) {

        activeTrackCover.src =
            "empty-photo-artist.png";

        activeTrackTitle.textContent =
            "Трек не выбран";

        activeTrackArtist.textContent =
            "—";

        activeTrackDetails.textContent =
            "—";

        activeTrackCurrentTime.textContent =
            "0:00";

        activeTrackDuration.textContent =
            "0:00";

        activeTrackProgress.value =
            0;

        activeTrackProgress.max =
            100;

        activeTrackPlay.textContent =
            "▶";

        return;
    }


    activeTrackCover.src =
        track.cover ||
        "empty-photo-artist.png";


    activeTrackTitle.textContent =
        track.title ||
        "Без названия";


    activeTrackArtist.textContent =
        track.artist ||
        "Неизвестный исполнитель";


    const details = [
        track.album,
        track.genre,
        track.year
    ].filter(Boolean);


    activeTrackDetails.textContent =
        details.length
            ? details.join(" • ")
            : "—";


    activeTrackDuration.textContent =
        track.duration ||
        "0:00";


    activeTrackPlay.textContent =
        currentAudio &&
        !currentAudio.paused
            ? "⏸"
            : "▶";
}


// ==================================================
// ЗАГРУЗКА ТРЕКОВ
// ==================================================

function loadTracks() {

    const store =
        db
            .transaction(
                "tracks",
                "readonly"
            )
            .objectStore(
                "tracks"
            );


    store.getAll().onsuccess =
        function(event) {

            const savedTracks =
                event.target.result;


            const list =
                document.querySelector(
                    ".my-music-list"
                );


            list.innerHTML = "";


            // ==========================================
            // ПОСЛЕДНИЙ АКТИВНЫЙ ТРЕК
            // ==========================================

            const settingsTransaction =
                db.transaction(
                    "settings",
                    "readonly"
                );


            const settingsStore =
                settingsTransaction.objectStore(
                    "settings"
                );


            settingsStore
                .get(
                    "lastActiveTrackId"
                )
                .onsuccess =
                function(event) {

                    const setting =
                        event.target.result;


                    // Если пользователь уже выбрал трек в текущей сессии,
                    // фоновое обновление библиотеки не должно менять выбор плеера.
                    if (currentAudio && currentTrack) {
                        const liveTrack = savedTracks.find(track => track.id === currentTrack.id);
                        if (liveTrack) {
                            currentTrack = liveTrack;
                            updateActiveTrack(liveTrack);
                            return;
                        }
                    }

                    if (setting) {

                        const lastActiveTrack =
                            savedTracks.find(
                                function(track) {

                                    return (
                                        track.id ===
                                        setting.value
                                    );
                                }
                            );


                        if (lastActiveTrack) {

                            currentTrack =
                                lastActiveTrack;


                            updateActiveTrack(
                                lastActiveTrack
                            );


                            return;
                        }
                    }


                    updateActiveTrack(
                        null
                    );
                };


            // ==========================================
            // ГЛАВНАЯ
            // ==========================================

            renderHomeTracks(
                savedTracks
            );


            // ==========================================
            // КАРТОЧКИ МОЕЙ МУЗЫКИ
            // ==========================================

            // Не создаём Audio-объекты при каждом обновлении списка.
            // На iOS Safari повторная загрузка media-элементов может
            // прерывать воспроизведение текущего трека.
            // Длительность вычисляется при импорте/замене файла.

            for (const track of savedTracks) {

                const card =
                    document.createElement(
                        "div"
                    );


                card.className =
                    "my-music-card";


                card.innerHTML = `
                    <div class="my-music-cover"><img src="${track.cover || "empty-photo-artist.png"}" alt="Обложка трека"></div>
                    <div class="my-music-info">
                        <h3>${escapeTrackText(track.title || "Без названия")}</h3>
                        <p>${escapeTrackText(track.artist || "Неизвестный исполнитель")}</p>
                        <span>${track.duration || "Неизвестно"}</span>
                    </div>
                `;
                attachTrackCardInteractions(card, track);


                list.appendChild(
                    card
                );
            }
        };
}


// ==================================================
// ВОСПРОИЗВЕДЕНИЕ ТРЕКА
// ==================================================

function playTrack(
    track,
    addToShuffleHistory = true
) {

    if (!track.audio) {

        alert(
            "У этого трека нет аудиофайла."
        );

        return;
    }


    // ==========================================
    // ПОСЛЕДНИЙ АКТИВНЫЙ ТРЕК
    // ==========================================

    saveSetting(
        "lastActiveTrackId",
        track.id
    );


    // ==========================================
    // НАЗВАЛИ ТЕКУЩИЙ ТРЕК
    // ==========================================

    if (
        currentTrack &&
        currentTrack.id === track.id &&
        currentAudio
    ) {

        if (
            currentAudio.paused
        ) {

            currentAudio.play().catch(error => {
                console.error("SoundWave: браузер не разрешил продолжить воспроизведение:", error);
                updatePlayerButton();
            });

        }
        else {

            currentAudio.pause();
        }


        updatePlayerButton();

        return;
    }


    // ==========================================
    // ОСТАНАВЛИВАЕМ ПРЕДЫДУЩИЙ
    // ==========================================

    if (currentAudio) {

        currentAudio.pause();
    }


    // ==========================================
    // ОСВОБОЖДАЕМ BLOB URL
    // ==========================================

    if (currentAudioUrl) {

        URL.revokeObjectURL(
            currentAudioUrl
        );

        currentAudioUrl =
            null;
    }


    // ==========================================
    // ИСТОЧНИК АУДИО
    // ==========================================

    let audioSource;


    if (
        track.audio instanceof Blob
    ) {

        currentAudioUrl =
            URL.createObjectURL(
                track.audio
            );


        audioSource =
            currentAudioUrl;
    }

    else if (
        typeof track.audio === "string"
    ) {

        audioSource =
            track.audio;
    }

    else {

        alert(
            "Не удалось открыть аудиофайл."
        );

        return;
    }


    // ==========================================
    // СОЗДАЁМ AUDIO
    // ==========================================

    const audio = new Audio(audioSource);
    currentAudio = audio;


    // ==========================================
    // ВОССТАНАВЛИВАЕМ ГРОМКОСТЬ
    // ==========================================

    const volume =
        Number(
            playerVolume.value
        );


    currentAudio.volume =
        volume;


    activeTrackVolume.value =
        volume;


    currentTrack =
        track;


    // ==========================================
    // SHUFFLE — ИСТОРИЯ
    // ==========================================

    if (
        isShuffle &&
        addToShuffleHistory
    ) {

        if (
            shuffleHistory.length === 0
        ) {

            shuffleHistory.push(
                track.id
            );

            shuffleHistoryIndex =
                0;
        }

        else {

            if (
                shuffleHistoryIndex <
                shuffleHistory.length - 1
            ) {

                shuffleHistory =
                    shuffleHistory.slice(
                        0,
                        shuffleHistoryIndex + 1
                    );
            }


            if (
                shuffleHistory[
                    shuffleHistory.length - 1
                ] !== track.id
            ) {

                shuffleHistory.push(
                    track.id
                );
            }


            shuffleHistoryIndex =
                shuffleHistory.length - 1;
        }
    }


    // ==========================================
    // ОБНОВЛЯЕМ ИНТЕРФЕЙС
    // ==========================================

    updateActiveTrack(
        track
    );


    playerCover.src =
        track.cover ||
        "empty-photo-artist.png";


    playerTitle.textContent =
        track.title ||
        "Без названия";


    playerArtist.textContent =
        track.artist ||
        "Неизвестный исполнитель";


    // ==========================================
    // METADATA
    // ==========================================

    audio.addEventListener(
        "loadedmetadata",
        function() {
            if (currentAudio !== audio) return;

            const duration =
                formatDuration(
                    audio.duration
                );


            playerDuration.textContent =
                duration;


            playerProgress.max =
                audio.duration;


            activeTrackDuration.textContent =
                duration;


            activeTrackProgress.max =
                audio.duration;
        }
    );


    // ==========================================
    // TIMEUPDATE
    // ==========================================

    audio.addEventListener(
        "timeupdate",
        function() {
            if (currentAudio !== audio) return;

            const currentTime =
                audio.currentTime;


            playerProgress.value =
                currentTime;


            playerCurrentTime.textContent =
                formatDuration(
                    currentTime
                );


            activeTrackProgress.value =
                currentTime;


            activeTrackCurrentTime.textContent =
                formatDuration(
                    currentTime
                );
        }
    );


    // ==========================================
    // PLAY
    // ==========================================

    audio.addEventListener(
        "play",
        function() {
            if (currentAudio === audio) updatePlayerButton();
        }
    );


    // ==========================================
    // PAUSE
    // ==========================================

    audio.addEventListener(
        "pause",
        updatePlayerButton
    );


    // ==========================================
    // ТРЕК ЗАКОНЧИЛСЯ
    // ==========================================

    audio.addEventListener(
        "ended",
        function() {
            if (currentAudio !== audio) return;

            playerProgress.value =
                0;


            playerCurrentTime.textContent =
                "0:00";


            activeTrackProgress.value =
                0;


            activeTrackCurrentTime.textContent =
                "0:00";


            // ==================================
            // REPEAT
            // ==================================

            if (currentAudio !== audio) return;

            if (isRepeat) {

                audio.currentTime =
                    0;


                audio.play().catch(error => {
        if (currentAudio === audio) {
            console.error("SoundWave: ошибка запуска трека:", error);
            updatePlayerButton();
        }
    });

                return;
            }


            // ==================================
            // СЛЕДУЮЩИЙ
            // ==================================

            switchTrack(
                1
            );
        }
    );


    // ==========================================
    // ЗАПУСК
    // ==========================================

    audio.play().catch(error => {
        if (currentAudio === audio) {
            console.error("SoundWave: ошибка запуска трека:", error);
            updatePlayerButton();
        }
    });

    updatePlayerButton();
}


// ==================================================
// PLAY / PAUSE — ОБНОВЛЕНИЕ КНОПОК
// ==================================================

function updatePlayerButton() {

    const isPlaying =
        currentAudio &&
        !currentAudio.paused;


    playerPlay.textContent =
        isPlaying
            ? "⏸"
            : "▶";


    activeTrackPlay.textContent =
        isPlaying
            ? "⏸"
            : "▶";
}


// ==================================================
// PLAY / PAUSE — НИЖНИЙ ПЛЕЕР
// ==================================================

// ЕДИНАЯ ЛОГИКА PLAY / PAUSE ДЛЯ ВСЕХ КНОПОК
async function togglePlayback() {
    if (currentAudio) {
        if (currentAudio.paused) {
            currentAudio.play().catch(error => {
                console.error("Не удалось продолжить воспроизведение:", error);
            });
        } else {
            currentAudio.pause();
        }
        return;
    }

    // После перезагрузки currentTrack может быть восстановлен,
    // но объект Audio ещё не создан. Создаём его заново.
    if (currentTrack && currentTrack.audio) {
        playTrack(currentTrack);
        return;
    }

    // Если пользователь нажал Play до завершения восстановления
    // последнего трека, запускаем самый недавно добавленный трек.
    if (!db) return;

    try {
        const tracks = await new Promise((resolve, reject) => {
            const request = db.transaction("tracks", "readonly")
                .objectStore("tracks")
                .getAll();
            request.onsuccess = () => resolve(request.result || []);
            request.onerror = () => reject(request.error);
        });

        const firstPlayableTrack = [...tracks].reverse()
            .find(track => track && track.audio);

        if (firstPlayableTrack) {
            playTrack(firstPlayableTrack);
        }
    } catch (error) {
        console.error("Не удалось загрузить трек для воспроизведения:", error);
    }
}


playerPlay.addEventListener("click", togglePlayback);


// ==================================================
// ПЕРЕКЛЮЧЕНИЕ ТРЕКОВ
// ==================================================

function switchTrack(
    direction
) {

    if (!currentTrack) {
        return;
    }


    const transaction =
        db.transaction(
            "tracks",
            "readonly"
        );


    const store =
        transaction.objectStore(
            "tracks"
        );


    store.getAll().onsuccess =
        function(event) {

            const tracks =
                event.target.result;


            if (!tracks.length) {
                return;
            }


            // ==========================================
            // SHUFFLE
            // ==========================================

            if (isShuffle) {

                // ==================================
                // НАЗАД
                // ==================================

                if (
                    direction === -1
                ) {

                    if (
                        shuffleHistoryIndex > 0
                    ) {

                        shuffleHistoryIndex--;


                        const previousTrackId =
                            shuffleHistory[
                                shuffleHistoryIndex
                            ];


                        const previousTrack =
                            tracks.find(
                                function(track) {

                                    return (
                                        track.id ===
                                        previousTrackId
                                    );
                                }
                            );


                        if (previousTrack) {

                            playTrack(
                                previousTrack,
                                false
                            );
                        }
                    }


                    return;
                }


                // ==================================
                // ВПЕРЁД ПО ИСТОРИИ
                // ==================================

                if (
                    direction === 1 &&
                    shuffleHistoryIndex <
                    shuffleHistory.length - 1
                ) {

                    shuffleHistoryIndex++;


                    const nextTrackId =
                        shuffleHistory[
                            shuffleHistoryIndex
                        ];


                    const nextTrack =
                        tracks.find(
                            function(track) {

                                return (
                                    track.id ===
                                    nextTrackId
                                );
                            }
                        );


                    if (nextTrack) {

                        playTrack(
                            nextTrack,
                            false
                        );
                    }


                    return;
                }


                // ==================================
                // ЕСЛИ ИСТОРИЯ ПУСТА
                // ==================================

                if (
                    shuffleHistory.length === 0
                ) {

                    shuffleHistory.push(
                        currentTrack.id
                    );


                    shuffleHistoryIndex =
                        0;
                }


                // ==================================
                // НЕИГРАВШИЕ ТРЕКИ
                // ==================================

                let availableTracks =
                    tracks.filter(
                        function(track) {

                            return (
                                !shuffleHistory.includes(
                                    track.id
                                )
                            );
                        }
                    );


                // ==================================
                // НОВЫЙ ЦИКЛ
                // ==================================

                if (
                    availableTracks.length === 0
                ) {

                    shuffleHistory = [
                        currentTrack.id
                    ];


                    shuffleHistoryIndex =
                        0;


                    availableTracks =
                        tracks.filter(
                            function(track) {

                                return (
                                    track.id !==
                                    currentTrack.id
                                );
                            }
                        );
                }


                // ==================================
                // ТОЛЬКО ОДИН ТРЕК
                // ==================================

                if (
                    availableTracks.length === 0
                ) {

                    return;
                }


                // ==================================
                // СЛУЧАЙНЫЙ ТРЕК
                // ==================================

                const randomIndex =
                    Math.floor(
                        Math.random() *
                        availableTracks.length
                    );


                const randomTrack =
                    availableTracks[
                        randomIndex
                    ];


                playTrack(
                    randomTrack,
                    true
                );


                return;
            }


            // ==========================================
            // ОБЫЧНЫЙ РЕЖИМ
            // ==========================================

            const currentIndex =
                tracks.findIndex(
                    function(track) {

                        return (
                            track.id ===
                            currentTrack.id
                        );
                    }
                );


            if (
                currentIndex === -1
            ) {
                return;
            }


            let nextIndex =
                currentIndex +
                direction;


            // Последний → первый

            if (
                nextIndex >=
                tracks.length
            ) {

                nextIndex =
                    0;
            }


            // Первый → последний

            if (
                nextIndex < 0
            ) {

                nextIndex =
                    tracks.length - 1;
            }


            const nextTrack =
                tracks[
                    nextIndex
                ];


            if (nextTrack) {

                playTrack(
                    nextTrack
                );
            }
        };
}


// ==================================================
// ПРЕДЫДУЩИЙ ТРЕК
// ==================================================

playerPrev.addEventListener(
    "click",
    function() {

        switchTrack(
            -1
        );
    }
);


// ==================================================
// СЛЕДУЮЩИЙ ТРЕК
// ==================================================

playerNext.addEventListener(
    "click",
    function() {

        switchTrack(
            1
        );
    }
);


// ==================================================
// SHUFFLE
// ==================================================

playerShuffle.addEventListener(
    "click",
    function() {

        isShuffle =
            !isShuffle;


        if (!isShuffle) {

            shuffleHistory = [];

            shuffleHistoryIndex =
                -1;
        }

        else {

            shuffleHistory = [];

            shuffleHistoryIndex =
                -1;


            if (currentTrack) {

                shuffleHistory.push(
                    currentTrack.id
                );


                shuffleHistoryIndex =
                    0;
            }
        }


        saveSetting(
            "shuffle",
            isShuffle
        );


        updatePlayerModes();
    }
);


// ==================================================
// REPEAT
// ==================================================

playerRepeat.addEventListener(
    "click",
    function() {

        isRepeat =
            !isRepeat;


        saveSetting(
            "repeat",
            isRepeat
        );


        updatePlayerModes();
    }
);


// ==================================================
// PLAY / PAUSE — АКТИВНЫЙ ТРЕК
// ==================================================

activeTrackPlay.addEventListener("click", function(event) {
    event.stopPropagation();
    togglePlayback();
});


// ==================================================
// ПРОГРЕСС — АКТИВНЫЙ ТРЕК
// ==================================================

activeTrackProgress.addEventListener(
    "input",
    function(event) {

        event.stopPropagation();


        if (!currentAudio) {
            return;
        }


        currentAudio.currentTime =
            Number(
                activeTrackProgress.value
            );
    }
);


// ==================================================
// ГРОМКОСТЬ — АКТИВНЫЙ ТРЕК
// ==================================================

activeTrackVolume.addEventListener(
    "input",
    function(event) {

        event.stopPropagation();


        const volume =
            Number(
                activeTrackVolume.value
            );


        if (currentAudio) {

            currentAudio.volume =
                volume;
        }


        playerVolume.value =
            volume;


        // Сохраняем громкость

        saveSetting(
            "volume",
            volume
        );
    }
);


// ==================================================
// ПРОГРЕСС — НИЖНИЙ ПЛЕЕР
// ==================================================

playerProgress.addEventListener(
    "input",
    function() {

        if (!currentAudio) {
            return;
        }


        currentAudio.currentTime =
            Number(
                playerProgress.value
            );
    }
);


// ==================================================
// ГРОМКОСТЬ — НИЖНИЙ ПЛЕЕР
// ==================================================

playerVolume.addEventListener(
    "input",
    function() {

        const volume =
            Number(
                playerVolume.value
            );


        if (currentAudio) {

            currentAudio.volume =
                volume;
        }


        activeTrackVolume.value =
            volume;


        // Сохраняем громкость

        saveSetting(
            "volume",
            volume
        );
    }
);


// ==================================================
// НАВИГАЦИЯ
// ==================================================

const navigationLinks =
    document.querySelectorAll(
        "aside a"
    );


const sections =
    document.querySelectorAll(
        "main > section"
    );


navigationLinks.forEach(
    function(link) {

        link.addEventListener(
            "click",
            function(event) {

                event.preventDefault();


                const id =
                    link
                        .getAttribute(
                            "href"
                        )
                        .substring(1);


                sections.forEach(
                    function(section) {

                        section.style.display =
                            "none";
                    }
                );


                document.getElementById(
                    id
                ).style.display =
                    "block";


                navigationLinks.forEach(
                    function(item) {

                        item.classList.remove(
                            "active"
                        );
                    }
                );


                link.classList.add(
                    "active"
                );
            }
        );
    }
);


// ==================================================
// ==================================================
 // ИСПОЛНИТЕЛИ — КАТАЛОГ И УПРАВЛЯЕМАЯ КАРТА
 // ==================================================

const artistSelect = document.querySelector("#artist-select");
const artistSearch = document.querySelector("#artist-search");
const artistSpace = document.querySelector(".artist-space");
const artistWorld = document.querySelector(".artist-world");
const artistSummary = document.querySelector("#artist-summary");
const artistZoomIn = document.querySelector("#artist-zoom-in");
const artistZoomOut = document.querySelector("#artist-zoom-out");
const artistReset = document.querySelector("#artist-reset");

let artists = [];
let artistTracks = [];
let cameraX = 0;
let cameraY = 0;
let artistZoom = 1;
let isDragging = false;
let dragMoved = false;
let dragStartX = 0;
let dragStartY = 0;
let dragCameraX = 0;
let dragCameraY = 0;
let activeArtistFilter = "all";

function normalizeArtistName(value) {
    return String(value || "")
        .normalize("NFKC")
        .trim()
        .replace(/\s+/g, " ")
        .toLocaleLowerCase("ru");
}

function getArtistLabel(track) {
    const value = String(track.artist || "").trim().replace(/\s+/g, " ");
    return value || "Без исполнителя";
}

function loadArtists() {
    if (!db) return;
    const transaction = db.transaction("tracks", "readonly");
    const request = transaction.objectStore("tracks").getAll();

    request.onsuccess = function() {
        artistTracks = Array.isArray(request.result) ? request.result : [];
        const groups = new Map();

        artistTracks.forEach(track => {
            const label = getArtistLabel(track);
            const key = normalizeArtistName(label) || "__unknown__";
            if (!groups.has(key)) {
                groups.set(key, { key, name: label, image: "empty-photo-artist.png", tracks: [] });
            } else if (label.length > groups.get(key).name.length) {
                groups.get(key).name = label;
            }
            groups.get(key).tracks.push(track);
        });

        artists = [...groups.values()].sort((a, b) =>
            a.name.localeCompare(b.name, "ru", { sensitivity: "base" })
        );

        const previous = artistSelect.value;
        artistSelect.replaceChildren(new Option("Все исполнители", "all"));
        artists.forEach(artist => artistSelect.add(new Option(
            `${artist.name} · ${artist.tracks.length}`,
            artist.key
        )));
        artistSelect.value = artists.some(item => item.key === previous) ? previous : "all";

        renderArtists();
        updateArtistSummary();
        requestAnimationFrame(centerArtists);
    };

    request.onerror = function() {
        console.error("Не удалось загрузить список исполнителей:", request.error);
        if (artistSummary) artistSummary.textContent = "Не удалось загрузить библиотеку исполнителей.";
    };
}

function updateArtistSummary(visibleCount = artists.length) {
    if (!artistSummary) return;
    const trackCount = artistTracks.length;
    const artistWord = visibleCount === 1 ? "исполнитель" : visibleCount >= 2 && visibleCount <= 4 ? "исполнителя" : "исполнителей";
    const trackWord = trackCount === 1 ? "трек" : trackCount >= 2 && trackCount <= 4 ? "трека" : "треков";
    artistSummary.textContent = `${visibleCount} ${artistWord} · ${trackCount} ${trackWord} в библиотеке`;
}

function renderArtists() {
    artistWorld.replaceChildren();

    const query = normalizeArtistName(artistSearch ? artistSearch.value : "");
    const selected = artistSelect ? artistSelect.value : "all";
    const filtered = artists.filter(artist =>
        (!query || normalizeArtistName(artist.name).includes(query)) &&
        (selected === "all" || artist.key === selected)
    );

    const columns = Math.max(1, Math.min(4, Math.floor(Math.max(320, artistSpace.clientWidth - 80) / 230)));
    const rows = Math.max(1, Math.ceil(filtered.length / columns));
    artistWorld.style.width = `${columns * 230 + 80}px`;
    artistWorld.style.height = `${rows * 205 + 80}px`;

    filtered.forEach((artist, index) => {
        const node = document.createElement("button");
        node.type = "button";
        node.className = "artist-node";
        node.style.left = `${40 + (index % columns) * 230}px`;
        node.style.top = `${35 + Math.floor(index / columns) * 205}px`;
        node.setAttribute("aria-label", `${artist.name}, ${artist.tracks.length} треков`);

        const image = document.createElement("img");
        image.src = artist.image;
        image.alt = "";
        image.loading = "lazy";

        const label = document.createElement("span");
        label.className = "artist-node-label";
        label.textContent = artist.name;

        const count = document.createElement("small");
        count.textContent = `${artist.tracks.length} ${artist.tracks.length === 1 ? "трек" : "треков"}`;

        node.append(image, label, count);
        node.addEventListener("click", () => {
            if (dragMoved) return;
            openArtist(artist);
        });
        artistWorld.appendChild(node);
    });

    if (!filtered.length) {
        const empty = document.createElement("div");
        empty.className = "artist-empty";
        empty.textContent = artists.length
            ? "Ничего не найдено. Измени запрос или фильтр."
            : "Пока нет добавленных треков. Добавь музыку — исполнители появятся здесь.";
        artistWorld.appendChild(empty);
        artistWorld.style.width = "100%";
        artistWorld.style.height = "100%";
    }

    updateArtistSummary(filtered.length);
    requestAnimationFrame(centerArtists);
}

function moveCamera(x, y) {
    cameraX = Number.isFinite(x) ? x : 0;
    cameraY = Number.isFinite(y) ? y : 0;
    artistWorld.style.transform = `translate(${cameraX}px, ${cameraY}px) scale(${artistZoom})`;
}

function centerArtists() {
    if (!artistSpace || !artistWorld) return;
    const worldWidth = artistWorld.offsetWidth * artistZoom;
    const worldHeight = artistWorld.offsetHeight * artistZoom;
    moveCamera(
        Math.max(12, (artistSpace.clientWidth - worldWidth) / 2),
        Math.max(12, (artistSpace.clientHeight - worldHeight) / 2)
    );
}

function setArtistZoom(nextZoom, anchorX, anchorY) {
    const next = Math.min(1.6, Math.max(0.55, nextZoom));
    if (next === artistZoom) return;
    const rect = artistSpace.getBoundingClientRect();
    const px = anchorX ?? rect.width / 2;
    const py = anchorY ?? rect.height / 2;
    const worldX = (px - cameraX) / artistZoom;
    const worldY = (py - cameraY) / artistZoom;
    artistZoom = next;
    moveCamera(px - worldX * artistZoom, py - worldY * artistZoom);
}

if (artistSearch) artistSearch.addEventListener("input", renderArtists);
if (artistSelect) artistSelect.addEventListener("change", renderArtists);
if (artistZoomIn) artistZoomIn.addEventListener("click", () => setArtistZoom(artistZoom + 0.15));
if (artistZoomOut) artistZoomOut.addEventListener("click", () => setArtistZoom(artistZoom - 0.15));
if (artistReset) artistReset.addEventListener("click", () => {
    artistZoom = 1;
    centerArtists();
});

if (artistSpace) {
    artistSpace.addEventListener("pointerdown", event => {
        if (event.target.closest(".artist-node")) return;
        isDragging = true;
        dragMoved = false;
        dragStartX = event.clientX;
        dragStartY = event.clientY;
        dragCameraX = cameraX;
        dragCameraY = cameraY;
        artistSpace.classList.add("is-dragging");
        artistSpace.setPointerCapture(event.pointerId);
    });

    artistSpace.addEventListener("pointermove", event => {
        if (!isDragging) return;
        const dx = event.clientX - dragStartX;
        const dy = event.clientY - dragStartY;
        if (Math.abs(dx) + Math.abs(dy) > 5) dragMoved = true;
        moveCamera(dragCameraX + dx, dragCameraY + dy);
    });

    const stopArtistDrag = () => {
        isDragging = false;
        artistSpace.classList.remove("is-dragging");
        setTimeout(() => { dragMoved = false; }, 0);
    };
    artistSpace.addEventListener("pointerup", stopArtistDrag);
    artistSpace.addEventListener("pointercancel", stopArtistDrag);
    artistSpace.addEventListener("lostpointercapture", stopArtistDrag);

    artistSpace.addEventListener("wheel", event => {
        event.preventDefault();
        const rect = artistSpace.getBoundingClientRect();
        setArtistZoom(artistZoom + (event.deltaY < 0 ? 0.08 : -0.08), event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });
}

const artistModal = document.querySelector("#artist-modal");
const artistModalClose = document.querySelector("#artist-modal-close");

function openArtist(artist) {
    const tracks = artist.tracks || artistTracks.filter(track =>
        normalizeArtistName(getArtistLabel(track)) === artist.key
    );

    document.querySelector("#artist-modal-image").src = artist.image;
    document.querySelector("#artist-modal-name").textContent = artist.name;
    document.querySelector("#artist-modal-tracks").textContent =
        `${tracks.length} ${tracks.length === 1 ? "трек" : "треков"}`;

    const list = document.querySelector("#artist-modal-tracks-list");
    list.replaceChildren();

    tracks.forEach(track => {
        const row = document.createElement("div");
        row.className = "artist-modal-track";

        const play = document.createElement("button");
        play.type = "button";
        play.className = "artist-track-play";
        play.textContent = "▶";
        play.setAttribute("aria-label", `Воспроизвести ${track.title || "трек"}`);
        play.addEventListener("click", event => {
            event.stopPropagation();
            playTrack(track);
        });

        const info = document.createElement("div");
        const title = document.createElement("span");
        title.textContent = track.title || "Без названия";
        const artistName = document.createElement("div");
        artistName.textContent = getArtistLabel(track);
        info.append(title, artistName);

        const duration = document.createElement("span");
        duration.textContent = track.duration || "Неизвестно";
        row.append(play, info, duration);
        row.addEventListener("click", () => playTrack(track));
        list.appendChild(row);
    });

    artistModal.classList.add("active");
}

window.addEventListener("resize", () => renderArtists());

if (artistModalClose) artistModalClose.addEventListener("click", () => artistModal.classList.remove("active"));
if (artistModal) artistModal.addEventListener("click", event => {
    if (event.target === artistModal) artistModal.classList.remove("active");
});
document.addEventListener("keydown", event => {
    if (event.key === "Escape") artistModal?.classList.remove("active");
});


// ПОЛНАЯ КАРТОЧКА ТРЕКА
// ==================================================

let trackCardClickTimer = null;

function escapeTrackText(value) {
    return String(value ?? "").replace(/[&<>"']/g, character => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[character]));
}

function attachTrackCardInteractions(card, track) {
    card.classList.add("track-card-interactive");
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.setAttribute("aria-label", `${track.title || "Трек"} — ${track.artist || "неизвестный исполнитель"}. Нажмите для воспроизведения, дважды — для редактирования.`);
    let ignoreNextDblClick = false;
    const open = () => {
        ignoreNextDblClick = true;
        openTrackCard(track);
    };
    // Запускаем звук непосредственно в обработчике нажатия.
    // Отложенный setTimeout теряет user activation в iOS Safari,
    // из-за чего браузер может отклонить audio.play().
    card.addEventListener("click", event => {
        if (event.target.closest("button,a,input,label")) return;
        if (event.detail >= 2) { open(); return; }
        playTrack(track);
    });
    card.addEventListener("dblclick", event => {
        if (event.target.closest("button,a,input,label")) return;
        if (ignoreNextDblClick) { ignoreNextDblClick = false; return; }
        open();
    });
    card.addEventListener("keydown", event => {
        if (event.target !== card) return;
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            playTrack(track);
        } else if (event.key === "F2") {
            event.preventDefault();
            openTrackCard(track);
        }
    });
}

function readImageAsOptimizedDataUrl(file) {
    return new Promise((resolve, reject) => {
        if (!file || !file.type.startsWith("image/")) {
            reject(new Error("Выбери файл изображения."));
            return;
        }
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Не удалось прочитать изображение."));
        reader.onload = () => {
            const image = new Image();
            image.onerror = () => reject(new Error("Изображение повреждено или не поддерживается."));
            image.onload = () => {
                const scale = Math.min(1, 640 / Math.max(image.naturalWidth, image.naturalHeight));
                const canvas = document.createElement("canvas");
                canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
                canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
                const context = canvas.getContext("2d");
                if (!context) { reject(new Error("Не удалось обработать изображение.")); return; }
                context.drawImage(image, 0, 0, canvas.width, canvas.height);
                resolve(canvas.toDataURL("image/jpeg", 0.72));
            };
            image.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

function openTrackCard(track) {
    document.querySelector(".track-full-card")?.remove();
    const card = document.createElement("div");
    card.className = "track-full-card";
    card.innerHTML = `
      <div class="track-full-card-content track-editor-content">
        <button class="track-full-card-close" type="button" aria-label="Закрыть">×</button>
        <div class="track-editor-cover-column">
          <img class="track-full-card-cover" src="${track.cover || "empty-photo-artist.png"}" alt="Обложка трека">
          <label class="track-editor-upload-cover">Изменить обложку<input class="track-editor-cover-input" type="file" accept="image/*" hidden></label>
          <button class="track-editor-reset-cover" type="button">Убрать обложку</button>
        </div>
        <div class="track-full-card-info track-editor-fields">
          <span class="track-editor-eyebrow">SOUNDWAVE · РЕДАКТОР ТРЕКА</span>
          <h2 class="track-editor-heading">Информация о треке</h2>
          <label>Название<input name="title" maxlength="180" value="${escapeTrackText(track.title || "")}"></label>
          <label>Исполнитель<input name="artist" maxlength="180" value="${escapeTrackText(track.artist || "")}"></label>
          <label>Альбом<input name="album" maxlength="180" value="${escapeTrackText(track.album || "")}"></label>
          <div class="track-editor-two-fields">
            <label>Жанр<input name="genre" maxlength="100" value="${escapeTrackText(track.genre || "")}"></label>
            <label>Год<input name="year" type="number" min="1900" max="2100" value="${escapeTrackText(track.year || "")}"></label>
          </div>
          <div class="track-editor-audio">
            <div><strong>Аудиофайл</strong><span>${escapeTrackText(track.originalFileName || "Локальный аудиофайл")}</span></div>
            <label class="track-editor-replace-audio">Заменить файл<input class="track-editor-audio-input" type="file" accept="audio/*,.mp3,.wav,.flac,.ogg,.m4a,.aac,.aiff,.opus,.wma,.mp4,.webm" hidden></label>
          </div>
          <p class="track-editor-status" role="status" aria-live="polite"></p>
          <div class="track-editor-actions">
            <button class="track-full-card-play" type="button">▶ Воспроизвести</button>
            <button class="track-editor-delete" type="button">Удалить трек</button>
            <button class="track-editor-save" type="button">Сохранить изменения</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(card);
    const close=()=>card.remove();
    const status=card.querySelector(".track-editor-status");
    const cover=card.querySelector(".track-full-card-cover");
    let editedCover=track.cover || "empty-photo-artist.png";
    let replacementAudio=null;
    card.querySelector(".track-full-card-close").addEventListener("click",close);
    card.addEventListener("click",event=>{if(event.target===card)close();});
    card.querySelector(".track-full-card-play").addEventListener("click",()=>playTrack(track));
    card.querySelector(".track-editor-cover-input").addEventListener("change",async event=>{
        const file=event.target.files?.[0]; if(!file)return;
        try { editedCover=await readImageAsOptimizedDataUrl(file); cover.src=editedCover; status.textContent="Обложка готова. Сохрани изменения."; }
        catch(error){status.textContent=error.message || "Не удалось загрузить обложку.";}
        event.target.value="";
    });
    card.querySelector(".track-editor-reset-cover").addEventListener("click",()=>{
        editedCover="empty-photo-artist.png"; cover.src=editedCover; status.textContent="Будет установлена стандартная обложка.";
    });
    card.querySelector(".track-editor-audio-input").addEventListener("change",event=>{
        replacementAudio=event.target.files?.[0] || null;
        if(replacementAudio) status.textContent="Выбран новый аудиофайл: "+replacementAudio.name+". Он заменится после сохранения.";
    });
    card.querySelector(".track-editor-save").addEventListener("click", async event => {
        const button = event.currentTarget;
        const title = card.querySelector('[name="title"]').value.trim();
        const artist = card.querySelector('[name="artist"]').value.trim();
        const yearValue = card.querySelector('[name="year"]').value.trim();
        if (!title || !artist) {
            status.textContent = "Название и исполнитель обязательны.";
            return;
        }
        if (yearValue && (!(yearValue.length === 4 && [...yearValue].every(ch => ch >= "0" && ch <= "9")) || Number(yearValue) < 1900 || Number(yearValue) > 2100)) {
            status.textContent = "Укажи корректный год от 1900 до 2100.";
            return;
        }
        if (!db) {
            status.textContent = "Локальная библиотека ещё не готова. Перезагрузи страницу и попробуй снова.";
            return;
        }

        button.disabled = true;
        status.textContent = "Сохраняем изменения…";
        try {
            let audioReplacement = null;
            let durationReplacement = null;
            if (replacementAudio) {
                audioReplacement = replacementAudio;
                try {
                    durationReplacement = await getAudioDuration(replacementAudio);
                } catch (_) {
                    audioReplacement = await convertAudioToMp3(replacementAudio);
                    durationReplacement = await getAudioDuration(audioReplacement);
                }
            }

            // Чтение и запись выполняются в одной readwrite-транзакции.
            // Это атомарно: если put не завершится, исходная запись останется целой.
            const database = await getSoundWaveDatabase();
            const savedTrack = await new Promise((resolve, reject) => {
                let transaction;
                let operationError = null;
                let updatedRecord = null;

                try {
                    transaction = database.transaction("tracks", "readwrite");
                    const store = transaction.objectStore("tracks");

                    transaction.oncomplete = () => resolve(updatedRecord);
                    transaction.onerror = event => {
                        operationError = operationError || event.target?.error || transaction.error;
                    };
                    transaction.onabort = () => reject(
                        getIndexedDBError(
                            operationError || transaction.error,
                            "Браузер отменил транзакцию сохранения."
                        )
                    );

                    const getRequest = store.get(track.id);
                    getRequest.onerror = () => {
                        operationError = getRequest.error || new Error("Не удалось прочитать текущую запись трека.");
                    };

                    getRequest.onsuccess = () => {
                        const existing = getRequest.result;
                        if (!existing) {
                            operationError = new Error("Трек не найден в локальной базе. Обнови библиотеку и попробуй снова.");
                            try { transaction.abort(); } catch (_) {}
                            return;
                        }

                        updatedRecord = {
                            ...existing,
                            title,
                            artist,
                            album: card.querySelector('[name="album"]').value.trim(),
                            genre: card.querySelector('[name="genre"]').value.trim(),
                            year: yearValue ? Number(yearValue) : "",
                            cover: editedCover
                        };

                        if (audioReplacement) {
                            updatedRecord.audio = audioReplacement;
                            updatedRecord.duration = formatDuration(durationReplacement);
                            updatedRecord.originalFileName = replacementAudio.name;
                            updatedRecord.audioFormat = audioReplacement.type || replacementAudio.type || "audio/unknown";
                        }

                        const putRequest = store.put(updatedRecord);
                        putRequest.onerror = () => {
                            operationError = putRequest.error || new Error("IndexedDB отклонила запись изменений.");
                        };
                    };
                } catch (error) {
                    reject(getIndexedDBError(error, "Не удалось начать транзакцию сохранения."));
                }
            });

            // Дополнительное чтение после commit: подтверждаем, что изменения действительно записаны.
            const verifiedTrack = await new Promise((resolve, reject) => {
                let transaction;
                try {
                    transaction = database.transaction("tracks", "readonly");
                    const request = transaction.objectStore("tracks").get(track.id);
                    request.onsuccess = () => resolve(request.result || null);
                    request.onerror = () => reject(getIndexedDBError(request.error, "Не удалось проверить сохранённую запись."));
                    transaction.onabort = () => reject(getIndexedDBError(transaction.error, "Проверка сохранения была прервана."));
                } catch (error) {
                    reject(getIndexedDBError(error, "Не удалось проверить сохранённую запись."));
                }
            });

            if (!verifiedTrack || verifiedTrack.title !== title || verifiedTrack.artist !== artist || verifiedTrack.cover !== editedCover) {
                throw new Error("Проверка после сохранения не пройдена. Изменения не подтверждены; повтори попытку.");
            }

            if (!savedTrack) throw new Error("База не вернула сохранённую запись.");
            if (currentTrack?.id === savedTrack.id) {
                // Не трогаем работающий HTMLAudioElement при обновлении только обложки/текста.
                currentTrack = savedTrack;
                updateActiveTrack(savedTrack);
                playerCover.src = savedTrack.cover || "empty-photo-artist.png";
                playerTitle.textContent = savedTrack.title;
                playerArtist.textContent = savedTrack.artist;
                if (audioReplacement && currentAudio) {
                    currentAudio.pause();
                    currentAudio = null;
                    if (currentAudioUrl) URL.revokeObjectURL(currentAudioUrl);
                    currentAudioUrl = null;
                    updatePlayerButton();
                }
            }

            status.textContent = "Изменения сохранены.";
            loadTracks();
            loadArtists();
            setTimeout(() => { if (card.isConnected) close(); }, 650);
        } catch (error) {
            console.error("Ошибка сохранения редактора трека:", error, {
                name: error?.name,
                message: error?.message,
                trackId: track?.id
            });
            status.textContent = getDatabaseErrorMessage(error, "сохранение трека");
            button.disabled = false;
        }
    });
    card.querySelector(".track-editor-delete").addEventListener("click",async()=>{
        if(!confirm("Удалить «"+(track.title||"этот трек")+"» из библиотеки? Это действие нельзя отменить."))return;
        try{
            await runSoundWaveWrite(
                "tracks",
                store => store.delete(track.id),
                "удаление трека"
            );
            if(currentTrack?.id===track.id){
                currentAudio?.pause(); currentAudio=null; currentTrack=null;
                if(currentAudioUrl)URL.revokeObjectURL(currentAudioUrl); currentAudioUrl=null;
                updateActiveTrack(null); playerCover.src="empty-photo-artist.png";
                playerTitle.textContent="Трек не выбран"; playerArtist.textContent="—"; updatePlayerButton();
            }
            close(); loadTracks(); loadArtists();
        }catch(error){status.textContent=error.message||"Не удалось удалить трек.";}
    });
}

// ДОБАВЛЕНИЕ ТРЕКА
// ==================================================

const addTrackButton =
    document.querySelector(
        "#add-track-button"
    );


const trackFileInput =
    document.querySelector(
        "#track-file-input"
    );


const addTrackForm =
    document.querySelector(
        "#add-track-form"
    );


const saveTrackButton =
    document.querySelector(
        "#save-track-button"
    );


const cancelTrackButton =
    document.querySelector(
        "#cancel-track-button"
    );


const trackFields = {

    title:
        document.querySelector(
            "#track-title"
        ),

    artist:
        document.querySelector(
            "#track-artist"
        ),

    album:
        document.querySelector(
            "#track-album"
        ),

    genre:
        document.querySelector(
            "#track-genre"
        ),

    year:
        document.querySelector(
            "#track-year"
        )
};


// ==================================================
// НАЧАЛЬНОЕ СОСТОЯНИЕ ФОРМЫ
// ==================================================

addTrackForm.classList.remove(
    "active"
);


trackFileInput.value =
    "";


// ==================================================
// ОТКРЫТИЕ ВЫБОРА ФАЙЛА
// ==================================================

addTrackButton.addEventListener(
    "click",
    function() {

        trackFileInput.click();
    }
);


// ==================================================
// ВЫБРАН MP3
// ==================================================

function cleanAudioFilePart(value) {
    return String(value || "")
        .replace(/\.[a-z0-9]{1,8}$/i, "")
        .replace(/^\s*\d{1,3}\s*[.\-_)]\s*/, "")
        .replace(/^\s*\[\d+\]\s*/, "")
        .replace(/\s*\[(?:official|audio|video|lyrics?|hq|hd|320\s?kbps|\d{4})\]\s*/gi, " ")
        .replace(/\s*\((?:official(?:\s+(?:music\s+)?(?:video|audio))?|audio|video|lyrics?|hq|hd|\d{4})\)\s*/gi, " ")
        .replace(/\s{2,}/g, " ")
        .replace(/^[\s.-]+|[\s.-]+$/g, "")
        .trim();
}

function parseAudioFileName(fileName) {
    const base = cleanAudioFilePart(String(fileName || "").replace(/\.[a-z0-9]{1,8}$/i, ""));
    const patterns = [
        { regex: /^(.+?)\s+[-–—]\s+(.+)$/, reverse: false },
        { regex: /^(.+?)\s+by\s+(.+)$/i, reverse: true },
        { regex: /^(.+?)__(.+)$/, reverse: false }
    ];

    for (const pattern of patterns) {
        const match = base.match(pattern.regex);
        if (!match) continue;
        const artist = cleanAudioFilePart(pattern.reverse ? match[2] : match[1]);
        const title = cleanAudioFilePart(pattern.reverse ? match[1] : match[2]);
        if (artist && title) return { artist, title, matched: true };
    }

    const underscoreParts = base.split(/_+/).map(cleanAudioFilePart).filter(Boolean);
    if (underscoreParts.length === 2) {
        return { artist: underscoreParts[0], title: underscoreParts[1], matched: true };
    }

    // Не угадываем границу исполнителя и названия в неоднозначном имени.
    // Лучше оставить полное название и дать онлайн-поиску шанс найти запись.
    return { artist: "", title: base.replace(/_+/g, " "), matched: false };
}

function formatAudioFileSize(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "Размер неизвестен";
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + " КБ";
    return (bytes / (1024 * 1024)).toFixed(1) + " МБ";
}

let metadataLookupToken = 0;

async function lookupTrackMetadata(parsed) {
    const title = String(parsed.title || "").trim();
    const artist = String(parsed.artist || "").trim();
    if (!title) return null;

    const normalize = value => String(value || "")
        .normalize("NFKC").toLocaleLowerCase("ru")
        .replace(/[^\p{L}\p{N}]+/gu, " ").trim();

    // Источник №1: iTunes Search API — обычно быстро возвращает альбом, жанр и год.
    const term = [artist, title].filter(Boolean).join(" ");
    try {
        const url = "https://itunes.apple.com/search?media=music&entity=song&limit=10&term=" + encodeURIComponent(term);
        const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error("iTunes HTTP " + response.status);
        const data = await response.json();
        const wantedTitle = normalize(title);
        const wantedArtist = normalize(artist);
        const ranked = (data.results || []).map(item => {
            const foundTitle = normalize(item.trackName);
            const foundArtist = normalize(item.artistName);
            let score = 0;
            const combined = normalize([item.artistName, item.trackName].filter(Boolean).join(" "));
            if (foundTitle === wantedTitle) score += 65;
            else if (foundTitle.includes(wantedTitle) || wantedTitle.includes(foundTitle)) score += 40;
            if (!wantedArtist && combined === wantedTitle) score += 100;
            else if (!wantedArtist && combined && (combined.includes(wantedTitle) || wantedTitle.includes(combined))) score += 75;
            if (wantedArtist && foundArtist === wantedArtist) score += 35;
            else if (wantedArtist && (foundArtist.includes(wantedArtist) || wantedArtist.includes(foundArtist))) score += 25;
            return { item, score };
        }).sort((a, b) => b.score - a.score);

        const best = ranked.find(entry => entry.score >= (artist ? 65 : 60));
        if (best) {
            const item = best.item;
            const year = String(item.releaseDate || "").match(/\b(19|20)\d{2}\b/);
            return {
                title: item.trackName || title,
                artist: item.artistName || artist,
                album: item.collectionName || "",
                genre: item.primaryGenreName || "",
                year: year ? year[0] : "",
                score: best.score,
                source: "Apple Music catalog"
            };
        }
    } catch (error) {
        console.warn("Поиск в iTunes недоступен, пробуем резервный каталог:", error);
    }

    // Источник №2: MusicBrainz — резервный вариант, если iTunes не нашёл уверенного совпадения.
    const terms = artist
        ? `recording:"${title.replace(/["\\]/g, " ")}" AND artist:"${artist.replace(/["\\]/g, " ")}"`
        : `recording:"${title.replace(/["\\]/g, " ")}"`;
    const url = "https://musicbrainz.org/ws/2/recording/?fmt=json&limit=5&query=" + encodeURIComponent(terms);
    const response = await fetch(url, {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(9000)
    });
    if (!response.ok) throw new Error(`Музыкальные каталоги недоступны (HTTP ${response.status}).`);

    const data = await response.json();
    const recordings = Array.isArray(data.recordings) ? data.recordings : [];
    const candidate = recordings
        .map(item => ({ item, score: Number(item.score) || 0 }))
        .sort((a, b) => b.score - a.score)
        .find(entry => entry.score >= (artist ? 75 : 90));

    if (!candidate) return null;
    const recording = candidate.item;
    const release = (recording.releases || []).find(item => item.title) || {};
    const tags = [...(recording.tags || [])].sort((a, b) => (b.count || 0) - (a.count || 0));
    const date = recording["first-release-date"] || release.date || "";
    const year = date.match(/\b(19|20)\d{2}\b/);

    return {
        title: recording.title || title,
        artist: recording["artist-credit"]?.map(item => (item.name || item.artist?.name || "") + (item.joinphrase || "")).join("").trim() || artist,
        album: release.title || "",
        genre: tags[0]?.name || "",
        year: year ? year[0] : "",
        score: candidate.score,
        source: "MusicBrainz"
    };
}

// Чтение встроенных ID3-тегов MP3 без внешних библиотек.
async function readEmbeddedAudioTags(file) {
    const tags = {};
    const decodeField = (bytes) => {
        if (!bytes || !bytes.length) return "";
        const encoding = bytes[0];
        const payload = bytes.slice(1);
        let decoder;
        try {
            if (encoding === 1) decoder = new TextDecoder("utf-16");
            else if (encoding === 2) decoder = new TextDecoder("utf-16be");
            else if (encoding === 3) decoder = new TextDecoder("utf-8");
            else decoder = new TextDecoder("windows-1252");
            return decoder.decode(payload).replace(/\u0000/g, "").trim();
        } catch (_) {
            return "";
        }
    };
    const setTag = (frame, value) => {
        const clean = String(value || "").trim();
        if (!clean) return;
        if (frame === "TIT2") tags.title = clean;
        else if (frame === "TPE1") tags.artist = clean;
        else if (frame === "TALB") tags.album = clean;
        else if (frame === "TCON") tags.genre = clean.replace(/^\((\d+)\)$/, "");
        else if (frame === "TYER" || frame === "TDRC") {
            const year = clean.match(/(?:19|20)\d{2}/);
            if (year) tags.year = year[0];
        }
    };

    // ID3v2.3 / ID3v2.4
    try {
        const head = new Uint8Array(await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).arrayBuffer());
        if (head.length >= 10 && head[0] === 73 && head[1] === 68 && head[2] === 51) {
            const version = head[3];
            const syncSafe = (offset) => ((head[offset] & 127) << 21) | ((head[offset + 1] & 127) << 14) | ((head[offset + 2] & 127) << 7) | (head[offset + 3] & 127);
            const tagSize = syncSafe(6);
            let offset = 10;
            if ((head[5] & 0x40) && version === 3 && offset + 4 <= head.length) {
                offset += 4 + ((head[offset] << 24) | (head[offset + 1] << 16) | (head[offset + 2] << 8) | head[offset + 3]);
            } else if ((head[5] & 0x40) && version === 4) {
                offset += 4 + syncSafe(offset);
            }
            const limit = Math.min(head.length, 10 + tagSize);
            while (offset + 10 <= limit) {
                const frame = String.fromCharCode(...head.slice(offset, offset + 4));
                if (!/^[A-Z0-9]{4}$/.test(frame)) break;
                const size = version === 4
                    ? (((head[offset + 4] & 127) << 21) | ((head[offset + 5] & 127) << 14) | ((head[offset + 6] & 127) << 7) | (head[offset + 7] & 127))
                    : ((head[offset + 4] << 24) | (head[offset + 5] << 16) | (head[offset + 6] << 8) | head[offset + 7]);
                if (!size || size < 0 || offset + 10 + size > limit) break;
                if (["TIT2", "TPE1", "TALB", "TCON", "TYER", "TDRC"].includes(frame)) {
                    setTag(frame, decodeField(head.slice(offset + 10, offset + 10 + size)));
                }
                offset += 10 + size;
            }
        }
    } catch (error) {
        console.warn("Не удалось прочитать ID3v2:", error);
    }

    // ID3v1 — резерв для старых MP3, если поля не найдены в ID3v2.
    if (file.size >= 128 && (!tags.title || !tags.artist || !tags.album || !tags.year)) {
        try {
            const tail = new Uint8Array(await file.slice(file.size - 128).arrayBuffer());
            if (String.fromCharCode(...tail.slice(0, 3)) === "TAG") {
                const decodeLegacy = bytes => new TextDecoder("windows-1252").decode(bytes).replace(/\u0000/g, "").trim();
                if (!tags.title) tags.title = decodeLegacy(tail.slice(3, 33));
                if (!tags.artist) tags.artist = decodeLegacy(tail.slice(33, 63));
                if (!tags.album) tags.album = decodeLegacy(tail.slice(63, 93));
                if (!tags.year) tags.year = decodeLegacy(tail.slice(93, 97));
            }
        } catch (error) {
            console.warn("Не удалось прочитать ID3v1:", error);
        }
    }
    return tags;
}

async function prepareTrackMetadata(file, resetFields = true) {
    const token = ++metadataLookupToken;
    const parsed = parseAudioFileName(file.name);
    const selectedName = document.querySelector("#selected-audio-name");
    const selectedMeta = document.querySelector("#selected-audio-meta");
    const assistStatus = document.querySelector("#metadata-assist-status");
    const lookupButton = document.querySelector("#metadata-lookup-button");

    if (selectedName) selectedName.textContent = file.name;
    if (selectedMeta) selectedMeta.textContent = formatAudioFileSize(file.size) + " · " + (file.type || "аудиофайл");

    if (resetFields) Object.values(trackFields).forEach(field => { field.value = ""; });

    let embedded = {};
    try {
        embedded = await readEmbeddedAudioTags(file);
    } catch (error) {
        console.warn("Не удалось прочитать встроенные теги:", error);
    }
    if (token !== metadataLookupToken) return;

    if (resetFields || !trackFields.title.value.trim()) trackFields.title.value = embedded.title || parsed.title || trackFields.title.value;
    if (resetFields || !trackFields.artist.value.trim()) trackFields.artist.value = embedded.artist || parsed.artist || trackFields.artist.value;
    if (resetFields || !trackFields.album.value.trim()) trackFields.album.value = embedded.album || trackFields.album.value;
    if (resetFields || !trackFields.genre.value.trim()) trackFields.genre.value = embedded.genre || trackFields.genre.value;
    if (resetFields || !trackFields.year.value.trim()) trackFields.year.value = embedded.year || trackFields.year.value;

    if (assistStatus) {
        const hasEmbedded = Object.values(embedded).some(Boolean);
        assistStatus.textContent = hasEmbedded
            ? "Прочитали встроенные теги аудиофайла. Ищем недостающие данные в онлайн-каталогах…"
            : (parsed.matched
                ? "Название и исполнитель извлечены из имени файла. Проверяем данные в онлайн-каталогах…"
                : "Проверяем встроенные теги и пробуем определить данные по имени файла и онлайн-каталогам…");
    }
    if (lookupButton) lookupButton.disabled = true;

    try {
        const searchTitle = embedded.title || parsed.title || trackFields.title.value;
        const searchArtist = embedded.artist || parsed.artist || trackFields.artist.value;
        const metadata = await lookupTrackMetadata({ title: searchTitle, artist: searchArtist });
        if (token !== metadataLookupToken) return;
        if (metadata) {
            // Встроенные теги надёжнее догадки по имени файла; каталог дополняет только пустые поля.
            if (!trackFields.title.value.trim() && metadata.title) trackFields.title.value = metadata.title;
            if (!trackFields.artist.value.trim() && metadata.artist) trackFields.artist.value = metadata.artist;
            if (!trackFields.album.value.trim() && metadata.album) trackFields.album.value = metadata.album;
            if (!trackFields.genre.value.trim() && metadata.genre) trackFields.genre.value = metadata.genre;
            if (!trackFields.year.value.trim() && metadata.year) trackFields.year.value = metadata.year;
            if (assistStatus) assistStatus.textContent =
                `Встроенные теги проверены; каталог: ${metadata.source} (совпадение ${metadata.score}). Проверь данные перед сохранением.`;
        } else if (assistStatus) {
            assistStatus.textContent = Object.values(embedded).some(Boolean)
                ? "Используем встроенные теги файла. Дополнительное совпадение в каталоге не найдено."
                : "Совпадение не найдено. Данные взяты из имени файла — проверь и при необходимости заполни вручную.";
        }
    } catch (error) {
        console.warn("Онлайн-поиск метаданных недоступен:", error);
        if (token === metadataLookupToken && assistStatus) {
            assistStatus.textContent = Object.values(embedded).some(Boolean)
                ? "Используем встроенные теги файла. Онлайн-каталог временно недоступен, но это не мешает добавлению."
                : "Онлайн-каталог временно недоступен. Название взято из имени файла — проверь данные и добавь трек вручную.";
        }
    } finally {
        if (token === metadataLookupToken && lookupButton) lookupButton.disabled = false;
    }
}

const metadataLookupButton = document.querySelector("#metadata-lookup-button");
if (metadataLookupButton) metadataLookupButton.addEventListener("click", async () => {
    const file = trackFileInput.files?.[0];
    if (file) await prepareTrackMetadata(file, false);
});

trackFileInput.addEventListener(
    "change",
    async function() {
        const file = trackFileInput.files[0];
        if (!file) return;
        addTrackForm.classList.add("active");
        document.body.classList.add("track-form-open");
        await prepareTrackMetadata(file);
        trackFields.title.focus();
    }
);


// ==================================================
// ОТМЕНА ДОБАВЛЕНИЯ
// ==================================================

cancelTrackButton.addEventListener("click", cancelAddingTrack);
const cancelTrackButtonSecondary = document.querySelector("#cancel-track-button-secondary");
if (cancelTrackButtonSecondary) cancelTrackButtonSecondary.addEventListener("click", cancelAddingTrack);


function cancelAddingTrack() {

    metadataLookupToken++;
    trackFileInput.value =
        "";


    Object
        .values(
            trackFields
        )
        .forEach(
            function(field) {

                field.value =
                    "";
            }
        );


    addTrackForm.classList.remove(
        "active"
    );


    document.body.classList.remove(
        "track-form-open"
    );
}


// ==================================================
// РАСШИРЕННАЯ ПОДДЕРЖКА АУДИОФОРМАТОВ (FFMPEG)
// ==================================================

let ffmpegInstance = null;
let ffmpegLoadPromise = null;
const audioFormatStatus = document.querySelector('#audio-format-status');

function setAudioFormatStatus(message) {
    if (audioFormatStatus) audioFormatStatus.textContent = message;
}

async function blobUrlFromRemoteFile(url, mimeType) {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Не удалось загрузить компонент аудиоконвертера.');
    return URL.createObjectURL(new Blob([await response.arrayBuffer()], { type: mimeType }));
}

async function getFFmpeg() {
    if (ffmpegInstance) return ffmpegInstance;
    if (!ffmpegLoadPromise) {
        ffmpegLoadPromise = (async function() {
            setAudioFormatStatus('Загружаем аудиодвижок FFmpeg… При первом запуске это может занять некоторое время.');
            const module = await import('https://esm.sh/@ffmpeg/ffmpeg@0.12.10');
            const ffmpeg = new module.FFmpeg();
            const coreBase = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd';
            const coreURL = await blobUrlFromRemoteFile(coreBase + '/ffmpeg-core.js', 'text/javascript');
            const wasmURL = await blobUrlFromRemoteFile(coreBase + '/ffmpeg-core.wasm', 'application/wasm');
            try { await ffmpeg.load({ coreURL, wasmURL }); }
            finally { URL.revokeObjectURL(coreURL); URL.revokeObjectURL(wasmURL); }
            ffmpegInstance = ffmpeg;
            return ffmpeg;
        })().catch(function(error) { ffmpegLoadPromise = null; throw error; });
    }
    return ffmpegLoadPromise;
}

async function convertAudioToMp3(file) {
    const ffmpeg = await getFFmpeg();
    const stamp = Date.now();
    const inputName = 'input_' + stamp + getSafeAudioExtension(file.name);
    const outputName = 'soundwave_converted_' + stamp + '.mp3';
    setAudioFormatStatus('Конвертируем файл в совместимый MP3… Не закрывай страницу.');
    const progressHandler = function(event) {
        if (typeof event.progress === 'number' && Number.isFinite(event.progress)) {
            const percent = Math.max(0, Math.min(100, Math.round(event.progress * 100)));
            setAudioFormatStatus('Конвертация аудио: ' + percent + '%');
        }
    };
    ffmpeg.on('progress', progressHandler);
    try {
        await ffmpeg.writeFile(inputName, new Uint8Array(await file.arrayBuffer()));
        const exitCode = await ffmpeg.exec(['-i', inputName, '-vn', '-map', '0:a:0', '-codec:a', 'libmp3lame', '-q:a', '2', outputName]);
        if (exitCode !== 0) throw new Error('FFmpeg не смог преобразовать этот аудиофайл.');
        const output = await ffmpeg.readFile(outputName);
        if (!output || !output.length) throw new Error('После конвертации получился пустой файл.');
        setAudioFormatStatus('Файл успешно подготовлен для SoundWave.');
        return new Blob([output], { type: 'audio/mpeg' });
    } finally {
        ffmpeg.off('progress', progressHandler);
        try { await ffmpeg.deleteFile(inputName); } catch (_) {}
        try { await ffmpeg.deleteFile(outputName); } catch (_) {}
    }
}

function getSafeAudioExtension(fileName) {
    const match = String(fileName || '').match(/\.[a-z0-9]{1,8}$/i);
    return match ? match[0].toLowerCase() : '.audio';
}

// ==================================================
// СОХРАНЕНИЕ ТРЕКА
// ==================================================

saveTrackButton.addEventListener(
    "click",
    async function() {

        // Онлайн-каталог нужен только для автозаполнения метаданных.
        // Сохранение трека выполняется локально через IndexedDB и не зависит от сети.
        if (!db) {
            const status = document.querySelector("#metadata-assist-status");
            if (status) status.textContent = "Локальное хранилище ещё не готово. Подожди пару секунд и нажми «Добавить в библиотеку» ещё раз.";
            saveTrackButton.disabled = false;
            return;
        }

        const file =
            trackFileInput.files[0];


        if (!file) {
            return;
        }


        if (
            !trackFields.title.value ||
            !trackFields.artist.value
        ) {

            alert(
                "Укажи название трека и исполнителя."
            );

            return;
        }


        saveTrackButton.disabled =
            true;


        try {

            let playableAudio = file;
            let seconds;
            try {
                seconds = await getAudioDuration(file);
                setAudioFormatStatus('Формат поддерживается браузером. Сохраняем без перекодирования.');
            } catch (nativeError) {
                playableAudio = await convertAudioToMp3(file);
                seconds = await getAudioDuration(playableAudio);
            }


            const track = {

                title:
                    trackFields.title.value,

                artist:
                    trackFields.artist.value,

                album:
                    trackFields.album.value,

                genre:
                    trackFields.genre.value,

                year:
                    trackFields.year.value.trim() ? Number(trackFields.year.value) : "",

                duration:
                    formatDuration(
                        seconds
                    ),

                cover:
                    "empty-photo-artist.png",

                audio:
                    playableAudio,

                originalFileName:
                    file.name,

                audioFormat:
                    playableAudio.type || file.type || 'audio/unknown'
            };


            const transaction =
                db.transaction(
                    "tracks",
                    "readwrite"
                );


            const store =
                transaction.objectStore(
                    "tracks"
                );


            store.add(
                track
            );


            transaction.oncomplete =
                function() {

                    console.log(
                        "Трек сохранён:",
                        track
                    );


                    addTrackForm.classList.remove(
                        "active"
                    );


                    document.body.classList.remove(
                        "track-form-open"
                    );


                    trackFileInput.value =
                        "";


                    Object
                        .values(
                            trackFields
                        )
                        .forEach(
                            function(field) {

                                field.value =
                                    "";
                            }
                        );


                    saveTrackButton.disabled =
                        false;


                    loadTracks();
                    loadArtists();
                };


            transaction.onerror =
                function(event) {
                    const error = event.target.error || transaction.error;
                    console.error("Ошибка сохранения:", error);
                    const status = document.querySelector("#metadata-assist-status");
                    if (status) {
                        status.textContent = error && error.name === "QuotaExceededError"
                            ? "В памяти устройства недостаточно места для сохранения этого аудиофайла."
                            : "Не удалось сохранить трек в локальную библиотеку. Проверь доступ к хранилищу и попробуй ещё раз.";
                    }
                    saveTrackButton.disabled = false;
                };

            transaction.onabort = function() {
                console.error("Сохранение трека отменено:", transaction.error);
                const status = document.querySelector("#metadata-assist-status");
                if (status) status.textContent = "Сохранение было прервано браузером. Попробуй ещё раз.";
                saveTrackButton.disabled = false;
            };

        }
        catch (error) {

            console.error(
                error
            );


            alert(
                "Не удалось прочитать или преобразовать этот аудиофайл. Возможно, формат не поддерживается либо файл повреждён."
            );


            saveTrackButton.disabled =
                false;
        }
    }
);


// ==================================================
// ОПРЕДЕЛЕНИЕ ДЛИТЕЛЬНОСТИ
// ==================================================

function getAudioDuration(
    file
) {

    return new Promise(
        function(resolve, reject) {

            const audio =
                new Audio();


            // ==================================
            // FILE / BLOB
            // ==================================

            if (
                file instanceof Blob
            ) {

                const url =
                    URL.createObjectURL(
                        file
                    );


                audio.addEventListener(
                    "loadedmetadata",
                    function() {

                        URL.revokeObjectURL(
                            url
                        );


                        resolve(
                            audio.duration
                        );
                    }
                );


                audio.addEventListener(
                    "error",
                    function() {

                        URL.revokeObjectURL(
                            url
                        );


                        reject(
                            new Error(
                                "Не удалось определить длительность"
                            )
                        );
                    }
                );


                audio.src =
                    url;
            }


            // ==================================
            // СТРОКА
            // ==================================

            else if (
                typeof file ===
                "string"
            ) {

                audio.addEventListener(
                    "loadedmetadata",
                    function() {

                        resolve(
                            audio.duration
                        );
                    }
                );


                audio.addEventListener(
                    "error",
                    function() {

                        reject(
                            new Error(
                                "Не удалось определить длительность"
                            )
                        );
                    }
                );


                audio.src =
                    file;
            }


            else {

                reject(
                    new Error(
                        "Неверный формат аудиофайла"
                    )
                );
            }
        }
    );
}


// ==================================================
// ФОРМАТ ДЛИТЕЛЬНОСТИ
// ==================================================

function formatDuration(
    seconds
) {

    const minutes =
        Math.floor(
            seconds / 60
        );


    const secondsLeft =
        Math.floor(
            seconds % 60
        );


    return (
        `${minutes}:${String(secondsLeft).padStart(2, "0")}`
    );
}


// ==================================================
// ГЛАВНАЯ — ПОСЛЕДНИЕ ТРЕКИ
// ==================================================

function renderHomeTracks(
    tracks
) {

    const recentList =
        document.querySelector(
            ".recent-tracks"
        );


    if (!recentList) {
        return;
    }


    recentList.innerHTML =
        "";


    const recentTracks =
        [...tracks]
            .reverse()
            .slice(
                0,
                5
            );


    recentTracks.forEach(
        function(track) {

            const card =
                document.createElement(
                    "div"
                );


            card.className =
                "track-card";


            card.innerHTML = `
                <div class="track-cover">
                    <img
                        src="${track.cover || "empty-photo-artist.png"}"
                        alt="Обложка трека"
                    >
                </div>

                <div class="track-info">
                    <h3>${track.title}</h3>
                    <p>${track.artist}</p>
                </div>
            `;


            attachTrackCardInteractions(card, track);


            recentList.appendChild(
                card
            );
        }
    );
}


// ==================================================
// ПОИСК ТРЕКОВ
// ==================================================

function searchTracks(
    query
) {

    const transaction =
        db.transaction(
            "tracks",
            "readonly"
        );


    const store =
        transaction.objectStore(
            "tracks"
        );


    store.getAll().onsuccess =
        function(event) {

            const tracks =
                event.target.result;


            const normalizedQuery =
                query
                    .toLowerCase()
                    .trim();


            if (
                !normalizedQuery
            ) {

                renderSearchResults(
                    []
                );

                return;
            }


            const results =
                tracks

                    .map(
                        function(track) {

                            const title =
                                (
                                    track.title ||
                                    ""
                                )
                                .toLowerCase();


                            const artist =
                                (
                                    track.artist ||
                                    ""
                                )
                                .toLowerCase();


                            let score =
                                0;


                            // Название

                            if (
                                title ===
                                normalizedQuery
                            ) {

                                score +=
                                    1000;
                            }

                            else if (
                                title.startsWith(
                                    normalizedQuery
                                )
                            ) {

                                score +=
                                    700;
                            }

                            else if (
                                title.includes(
                                    normalizedQuery
                                )
                            ) {

                                score +=
                                    500;
                            }


                            // Исполнитель

                            if (
                                artist ===
                                normalizedQuery
                            ) {

                                score +=
                                    900;
                            }

                            else if (
                                artist.startsWith(
                                    normalizedQuery
                                )
                            ) {

                                score +=
                                    650;
                            }

                            else if (
                                artist.includes(
                                    normalizedQuery
                                )
                            ) {

                                score +=
                                    450;
                            }


                            return {
                                track:
                                    track,

                                score:
                                    score
                            };
                        }
                    )

                    .filter(
                        function(result) {

                            return (
                                result.score >
                                0
                            );
                        }
                    )

                    .sort(
                        function(a, b) {

                            return (
                                b.score -
                                a.score
                            );
                        }
                    );


            renderSearchResults(
                results.map(
                    function(result) {

                        return result.track;
                    }
                )
            );
        };
}


// ==================================================
// ОТОБРАЖЕНИЕ РЕЗУЛЬТАТОВ ПОИСКА
// ==================================================

function renderSearchResults(
    results
) {

    searchResults.innerHTML =
        "";


    if (
        results.length === 0
    ) {

        searchResults.innerHTML =
            "<p>Ничего не найдено.</p>";

        return;
    }


    results.forEach(
        function(track) {

            const result =
                document.createElement(
                    "div"
                );


            result.className =
                "search-result";


            result.innerHTML = `
                <img
                    src="${track.cover || "empty-photo-artist.png"}"
                >

                <div class="search-result-info">
                    <strong>${track.title}</strong>
                    <span>${track.artist}</span>
                </div>

                <span class="search-result-duration">
                    ${track.duration || "—"}
                </span>
            `;


            attachTrackCardInteractions(result, track);


            searchResults.appendChild(
                result
            );
        }
    );
}


// ==================================================
// ПОИСК — SUBMIT
// ==================================================

searchForm.addEventListener(
    "submit",
    function(event) {

        event.preventDefault();


        searchTracks(
            searchInput.value
        );
    }
);


// ==================================================
// ПОИСК — INPUT
// ==================================================

searchInput.addEventListener(
    "input",
    function() {

        const query =
            searchInput.value.trim();


        if (
            query === ""
        ) {

            searchResults.innerHTML =
                "";

            return;
        }


        searchTracks(
            query
        );
    }
);


// ==================================================
// ДВОЙНОЙ КЛИК ПО АКТИВНОМУ ТРЕКУ
// ==================================================

const activeTrack =
    document.querySelector(
        ".current-active-track"
    );


const bottomPlayer =
    document.querySelector(
        ".bottom-player"
    );


function handleTrackDoubleClick(
    event
) {

    if (
        event.target.closest(
            "button"
        )
    ) {
        return;
    }


    if (
        event.target.closest(
            "input"
        )
    ) {
        return;
    }


    if (!currentTrack) {
        return;
    }


    openTrackCard(
        currentTrack
    );
}


activeTrack.addEventListener(
    "dblclick",
    handleTrackDoubleClick
);


bottomPlayer.addEventListener(
    "dblclick",
    handleTrackDoubleClick
);
