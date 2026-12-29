// js/gameManager.js - Manages the overall game flow and coordination

import { Flyover } from './flyover.js';
import { prefersLowDetail } from './sceneSetup.js';
import * as GameState from './gameState.js';
import * as Physics from './physics.js';
import * as Course from './course.js';
import * as Camera from './camera.js';
import * as UI from '../ui.js';
import * as Controls from './controls.js';
import { getClub } from './clubs.js';
import { MAX_STROKES_PER_HOLE } from './rules.js';
import { followShadowLight } from './lighting.js';
import { FlightClock } from './flightClock.js';
import { createAutoAdvance } from './autoAdvance.js';
import { eventBus } from './events.js';
import { HostSession } from './net/HostSession.js';
import { LobbyPanel } from './ui/LobbyPanel.js';
import { BallEffects } from './effects/BallEffects.js';
import { RoundEnd, finalLines } from './ui/RoundEnd.js';
import { roundPath } from './ui/landing.js';
import { FULL_ROUND } from './courses/roundOptions.js';
import { loadHoles, loadRound } from './roundLoader.js';
import { conditionsFrom } from './weather/conditions.js';
import { GameSound } from './audio/GameSound.js';
import logger from './utils/logger.js'; // Import logger

const LIE_NAMES = {
    green: 'On the green!',
    fairway: 'On the fairway!',
    rough: 'In the rough.',
    bunker: 'In the bunker.',
    water: 'In the water.'
};

function safeStorage() {
    try {
        return window.localStorage;
    } catch {
        return null; // Blocked storage
    }
}

export class GameManager {
    /**
     * @param {Object} round - From loadRound
     */
    constructor(scene, camera, renderer, ball, directionArrow, shadowLight, round, resolution = null, look = null, lookSwitch = null) {
        Object.assign(this, { resolution, look, lookSwitch, flightClock: new FlightClock() });
        this.useRound(round);
        this.scene = scene;
        this.camera = camera;
        this.renderer = renderer;
        this.ball = ball;
        this.directionArrow = directionArrow;
        this.shadowLight = shadowLight;
        this.autoAdvance = createAutoAdvance({ onAdvance: () => eventBus.emit('nextHoleButtonClicked') });

        this.animationFrame = null;
        this.hostSession = null;
        this.roundSummaryShown = false;
    }

    showRoundSummary() {
        const scoreCard = GameState.getScoreCard();
        const strokes = scoreCard.reduce((sum, hole) => sum + hole.strokes, 0);
        const toPar = scoreCard.reduce((sum, hole) => sum + hole.toPar, 0);
        const toParText = toPar === 0 ? 'E' : toPar > 0 ? `+${toPar}` : String(toPar);

        UI.resultsPanel.hide();
        this.showRoundEnd([`${strokes} strokes (${toParText})`]);
        this.roundSummaryShown = true;
    }

    /** Takes over a loaded round; the first hole is drawn separately */
    useRound({ course, realHoles, conditions, firstHole, totalHoles }) {
        Object.assign(this, { course, realHoles, conditions });
        GameState.setRound({ firstHole, totalHoles });
        document.getElementById('game-credit').hidden = !course;
        document.getElementById('game-survey').textContent = course?.credit ?? '';
    }

    showRoundEnd(lines) {
        document.body.classList.add('round-over');
        this.lookSwitch?.close?.(); // It would keep the arrow keys
        this.roundEnd ??= new RoundEnd(document.body, {
            onChoose: next => this.playNext(next),
            onMenu: () => window.location.assign('index.html'),
            menuLabel: this.hostSession ? 'Main menu (closes this room)' : 'Main menu',
            takesFocus: true
        });
        this.roundEnd.show({ ...GameState.getRound(), courseId: this.course?.id ?? null, lines });
    }

    hideRoundEnd() {
        document.body.classList.remove('round-over');
        this.roundEnd?.hide();
        this.roundSummaryShown = false;
    }

    /**
     * More holes on this card, or a new round here or on another course
     * @param {Object} next - From validateNext
     */
    async playNext(next) {
        if (this.isLoadingRound) return;
        this.isLoadingRound = true;
        this.roundEnd?.setBusy(true, 'Getting the course ready…');
        try {
            await (next.action === 'more' ? this.addHoles(next.holes) : this.changeRound(next));
            this.hideRoundEnd();
        } catch (error) {
            console.error('Could not set up the next round', error);
            this.roundEnd?.setBusy(false, 'That course could not be loaded. Try again.');
        } finally {
            this.isLoadingRound = false;
        }
    }

    async addHoles(wanted) {
        const { first, count } = GameState.getRound();
        const left = (this.course?.holes.length ?? FULL_ROUND) - (first + count - 1);
        const more = Math.min(wanted, left);
        if (more < 1) throw new Error('No holes left on this course');
        if (this.course) {
            const added = await loadHoles(this.course, first + count, more);
            this.realHoles = new Map([...this.realHoles, ...added]);
        }
        GameState.extendRound(more);
        if (this.hostSession) this.hostSession.keepPlaying();
        else if (GameState.nextHole()) this.generateNewHole();
    }

    async changeRound({ courseId, holes }) {
        this.wantedConditions ??= this.conditions.choice; // Kept while a course without live weather is played
        const choice = this.wantedConditions;
        const isLiveWithoutPlace = choice.mode === 'live' && !courseId;
        const round = await loadRound({ courseId, holes, conditions: isLiveWithoutPlace ? conditionsFrom('') : choice });
        this.useRound(round);
        GameState.resetGame();
        this.generateNewHole();
        UI.scorecard.updateScoreCard(GameState.getScoreCard(), GameState.getTotalHoles());
        window.history.replaceState(null, '', roundPath(this.hostSession ? 'host' : 'solo', { courseId, holes, conditions: choice })); // So a reload stays here
        this.hideRoundEnd(); // First, or the lobby's start button cannot take the focus
        if (!this.isRoomLost) this.hostSession?.reopen();
    }

    start() {
        // Initialize modules
        Camera.initCamera(this.camera);
        Camera.setGround(Course.getTerrainHeightAt);
        Course.initCourse(this.scene, { low: prefersLowDetail(), look: this.look });
        this.effects = new BallEffects(this.scene, { heightAt: Course.getTerrainHeightAt, waterLevelAt: Course.getWaterLevelAt });
        this.flyover = new Flyover({ scene: this.scene, camera: this.camera, heightAt: Course.getTerrainHeightAt, surfaceAt: Course.getSurfaceAt });
        UI.initUI();
        
        this.sound = new GameSound({ bus: eventBus, storage: safeStorage() });
        this.sound.attach(document.body);

        // Initialize game state after creating game objects
        GameState.initGameState(this.scene, this.ball, this.directionArrow);
        
        // Register game state callbacks for UI updates
        this.registerGameStateCallbacks();

        // Setup listeners for UI events
        this.setupUIEventListeners();
        
        // Initialize controls last, after all other modules
        Controls.initControls();
        
        if (new URLSearchParams(window.location.search).has('host')) {
            this.startHostSession();
        }

        // Generate the first hole
        this.generateNewHole();
        this.lookSwitch?.settle(this);
        if (this.conditions.failed) UI.showTemporaryMessage('Live weather is unavailable right now. The round starts in classic conditions and changes on the next hole once it is back.');
        
        // Start animation loop
        this.animate();
        
        // Setup window resize handler
        window.addEventListener('resize', this.onWindowResize.bind(this));
    }

    registerGameStateCallbacks() {
        eventBus.on('gameStateChanged', (data) => {
            this.handleStateChange(data.oldState, data.newState);
            UI.updateUI(data.fullState);
        });

        eventBus.on('ballMoved', ({ distanceToHole }) => {
            const distanceYards = Math.round(distanceToHole / Physics.YARDS_TO_UNITS);
            UI.gameInfo.updateStatusText(`Distance to hole: ${distanceYards} yards`);
        });

        eventBus.on('treeHit', ({ part }) => {
            UI.showTemporaryMessage(part === 'trunk' ? 'Off the trunk!' : 'Through the leaves!');
        });

        eventBus.on('flagChanged', ({ isIn }) => Course.setFlag(isIn));
        eventBus.on('flagHit', ({ speed }) => {
            Course.hitFlag(speed);
            UI.showTemporaryMessage('Off the flagstick!');
        });

        eventBus.on('outOfBounds', (data) => {
            if (data.strokes < MAX_STROKES_PER_HOLE) {
                const where = data.dropped ? 'Dropped at the water\'s edge' : 'Back to the last spot';
                UI.showTemporaryMessage(`${data.inWater ? 'In the water!' : 'Out of bounds!'} ${where} with a penalty stroke. Now playing ${data.strokes + 1}.`);
            }
        });

        eventBus.on('holeDataUpdated', (data) => {
            UI.gameInfo.updateHoleInfo(data.holeData);
            UI.updateUI(data.fullState);
        });

        eventBus.on('windDataUpdated', (data) => {
            Course.setWind(data.windData);
            UI.gameInfo.updateWindInfo(data.windData, this.realHoles?.get(GameState.getCurrentHole())?.bearing);
            UI.updateUI(data.fullState);
        });

        eventBus.on('directionUpdated', (data) => {
            UI.aimControl.show(data.direction);
            UI.gameInfo.updateStatusText(`Direction: ${data.direction}°`);
        });

        eventBus.on('clubSelected', (data) => {
            if (!data || typeof data !== 'object') return;
            UI.clubSelection.updateSelection(data.clubName);
            UI.gameInfo.updateClubInfo(data.clubName, data.fullState.distanceToHole);
        });

        eventBus.on('shotComplete', (data) => {
            this.handleShotComplete(data.distanceToHole, data.strokes);
        });

        eventBus.on('holeComplete', (data) => {
            this.handleHoleComplete(data.scoreName, data.shotInfo, data.strokes, data.relativeToPar, data.scoreCard);
        });
    }

    setupUIEventListeners() {
        const acceptsLocalInput = () => !this.hostSession && Controls.areControlsEnabled();

        eventBus.on('swingButtonClicked', () => {
            if (!acceptsLocalInput()) return;
            GameState.startPowerMeter();
        });

        eventBus.on('powerButtonClicked', () => {
            if (!acceptsLocalInput()) return;
            const powerValue = UI.powerMeter.stopAnimation();
            GameState.setPower(powerValue);
        });

        eventBus.on('accuracyButtonClicked', () => {
            if (!acceptsLocalInput()) return;
            const accuracyValue = UI.accuracyMeter.stopAnimation();
            GameState.setAccuracy(accuracyValue);
        });

        eventBus.on('nextHoleButtonClicked', () => {
            if (!acceptsLocalInput()) return;
            this.autoAdvance.cancel();
            if (this.roundSummaryShown) return; // The panel for the next round is up
            if (GameState.isRoundComplete()) {
                this.showRoundSummary();
                return;
            }
            UI.resultsPanel.hide();
            if (GameState.nextHole()) {
                this.generateNewHole();
            }
        });

        eventBus.on('lookRequested', ({ held }) => {
            if (!held || GameState.getGameState() !== GameState.GameState.AIMING) return this.flyover.stop();
            this.flyover.start({ from: { ...this.ball.position }, pin: GameState.getHolePosition(), isPutt: GameState.getCurrentClub() === 'putter' });
        });
        eventBus.on('gameStateChanged', ({ newState }) => newState !== GameState.GameState.AIMING && this.flyover.cut());

        eventBus.on('flagRequested', ({ isIn }) => acceptsLocalInput() && GameState.setFlagIn(isIn));

        eventBus.on('biteChanged', ({ bite }) => GameState.setBite(bite));

        eventBus.on('adjustDirectionRequested', (amount) => {
            if (!acceptsLocalInput()) return;
            GameState.adjustDirection(amount);
        });

        eventBus.on('clubSelected', (clubName) => {
            if (typeof clubName !== 'string') return;
            if (!acceptsLocalInput()) return;
            GameState.setCurrentClub(clubName);
        });

        eventBus.on('controlModeChangeRequested', (controlMode) => {
            if (!acceptsLocalInput()) return;
            GameState.setControlMode(controlMode);
        });

        eventBus.on('trackballShotRequested', (intent) => {
            if (!acceptsLocalInput()) return;
            GameState.takeShotFromIntent(intent);
        });
        
        eventBus.on('simulateSpecificButtonPressRequested', (data) => {
            if (!acceptsLocalInput()) return;
            
            const gameState = data?.gameState || GameState.getGameState();

            if (gameState === GameState.GameState.AIMING) {
                GameState.startPowerMeter();
            } else if (gameState === GameState.GameState.POWER) {
                eventBus.emit('powerButtonClicked');
            } else if (gameState === GameState.GameState.ACCURACY) {
                eventBus.emit('accuracyButtonClicked');
            } else if (gameState === GameState.GameState.COMPLETE) {
                eventBus.emit('nextHoleButtonClicked');
            }
        });
    }

    handleStateChange(oldState, newState) {
        if (oldState === newState) return;
        logger.info(`Game state changed from ${oldState} to ${newState}`);
    }

    handleShotComplete(distanceToHole, strokes) {
        const distanceYards = Math.round(distanceToHole / Physics.YARDS_TO_UNITS);
        const surface = Course.getSurfaceAt(this.ball.position.x, this.ball.position.z);
        let message;
        if (distanceToHole < 1) {
            message = `So close! Tap in for ${strokes + 1}.`;
        } else if (distanceToHole < 3) {
            message = `Nice approach! ${distanceYards} yards from the hole.`;
        } else {
            message = `${LIE_NAMES[surface]} ${distanceYards} yards from the hole.`;
        }
        UI.showTemporaryMessage(message);
    }

    startHostSession() {
        const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const socket = new WebSocket(`${protocol}://${window.location.host}/ws`);
        const lobby = new LobbyPanel({
            onStart: () => this.hostSession.requestStart(),
            onNextHole: () => this.hostSession.nextHole()
        });

        this.hostSession = new HostSession({
            socket: { send: data => socket.readyState === WebSocket.OPEN && socket.send(data) },
            game: GameState,
            bus: eventBus,
            requestNewHole: () => this.generateNewHole(),
            onNext: next => this.playNext(next),
            onChange: (view) => {
                lobby.render(view);
                if (view.phase !== 'round-complete') return;
                this.showRoundEnd(finalLines(view.players));
            }
        });

        socket.addEventListener('open', () => this.hostSession.open());
        socket.addEventListener('message', event => this.hostSession.handleMessage(event.data));
        socket.addEventListener('close', () => {
            this.isRoomLost = true;
            this.hideRoundEnd();
            lobby.render({ ...this.hostSession.view(), phase: 'disconnected' });
        });
        lobby.render(this.hostSession.view());
    }

    handleHoleComplete(scoreName, shotInfo, strokes, relativeToPar, scoreCard) {
        if (this.hostSession) return;
        const distanceYards = shotInfo.distanceYards ?? 0;

        UI.resultsPanel.displayResults(
            `${scoreName}! (${strokes} strokes)`,
            shotInfo,
            distanceYards,
            strokes,
            relativeToPar
        );
        UI.scorecard.updateScoreCard(scoreCard, GameState.getTotalHoles());
        this.autoAdvance.schedule();
    }



    generateNewHole() {
        const real = this.realHoles?.get(GameState.getCurrentHole());
        const { sky, wind } = this.conditions.onHole(real?.bearing);
        Course.setSky(sky);
        const holeData = real ? Course.showRealHole(real) : Course.generateNewHole();
        GameState.setHoleData({ ...holeData, sky });
        GameState.generateWind(wind);
        UI.gameInfo.windDial?.setNote(this.conditions.note);
        const weatherCredit = document.getElementById('game-weather');
        if (weatherCredit) weatherCredit.hidden = !this.conditions.note;
        this.conditions.refresh(); // Ready for the next hole
    }

    animate() {
        this.animationFrame = requestAnimationFrame(this.animate.bind(this));
        
        if (GameState.getGameState() === GameState.GameState.IN_FLIGHT) {
            for (let i = this.flightClock.steps(performance.now()); i > 0; i--) {
                GameState.updateBallPhysics();
                this.effects.follow('ball', this.ball, this.camera.position); // Each step, so spin, tracer and splash suit any frame rate
            }
            this.hostSession?.sampleFlight(this.ball.position, performance.now());
        } else {
            this.flightClock.stop();
            this.effects.follow('ball', this.ball, this.camera.position);
        }
        
        this.effects.tick(performance.now());
        followShadowLight(this.shadowLight, this.ball.position);
        Course.setClearing(this.ball.position);
        Course.tick(this.camera.position, this.ball.position);
        UI.gameInfo.windDial?.face(this.camera);
        this.resolution?.tick(performance.now());
        this.lookSwitch?.tick(performance.now());
        this.flyover.render(performance.now(), () => {
            if (this.flyover.progress) Course.seeFrom(this.camera.position, this.ball.position);
            (this.look ?? this.renderer).render(this.scene, this.camera);
        });
    }

    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }
}
