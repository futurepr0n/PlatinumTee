// physics.js - Handles ball physics, collision detection, and movement

// Conversion constants
const YARDS_TO_UNITS = 0.5; // 1 game unit = 2 yards

// Physics settings
const GRAVITY = 0.011;
const AIR_RESISTANCE = 0.994;
const GROUND_FRICTION = 0.82;

// Power Scaling Constants
const POWER_SCALE_HORIZONTAL_MULTIPLIER = 0.84;
const POWER_SCALE_HORIZONTAL_OFFSET = 0.12;

const PUTTER_VERTICAL_POWER = 0.001;
const PUTTER_VERTICAL_POWER_MULTIPLIER = 0.02;
const DEFAULT_VERTICAL_POWER_OFFSET = 0.12;

// New Constants for Magic Numbers
const BALL_RADIUS = 0.1; // Derived from ballGeometry in main.js
// Wind works through drag: the ball feels the air rushing past it, so a headwind costs more than a tailwind gives
const WIND_UNITS_PER_MPH = 0.0078; // The game's flight runs faster than real time, and its wind with it
const WIND_DRAG = 0.0082;
const WIND_CURVE = 0.08; // How much more a fast ball feels it than a slow one
const HEADWIND = 1.2, TAILWIND = 0.8; // A headwind holds the ball up in the air; a tailwind takes lift away
const WIND_REFERENCE_HEIGHT = 5.5; // units; 10 m, where wind speeds are measured
const WIND_SHEAR = 0.15; // Near the ground the wind is slower
const AIRBORNE_EPSILON = 0.02;
const WIND_MIN_HEIGHT = 0.5;
const SIDEWAYS_GROUND_DAMPING = 0.3;
const SIDESPIN_ACCEL = 0.0035;
const SIDESPIN_DECAY = 0.995;
const LANDING_KICK = 0.15;
const BACKSPIN_CHECK = 0.5;
// Roll or bite chosen by the player, from -1 to 1; the flight is the same, only the ground game changes
const BITE_CHECK = 0.35, BITE_LOFT_CHECK = 0.7; // A lofted club bites harder, enough to draw the ball back a little
const BITE_GRIP = Object.freeze({ green: 1, fairway: 0.8, rough: 0.4, bunker: 0.3 });
const ROLL_KEEP = 0.22; // Extra forward pace a rolling ball holds on landing
const BITE_DRAG = 0.6, ROLL_GLIDE = 0.45;
const BITE_PUTT = 0.1; // A putt runs this much longer or shorter
const HOLE_RADIUS = 0.1875;
const HOLE_RADIUS_SQUARED = HOLE_RADIUS * HOLE_RADIUS; // For faster distance checks
const HOLE_ENTRY_SPEED_THRESHOLD = 0.1;
const HOLE_VERTICAL_TOLERANCE = 0.2; // Ball Y position tolerance for hole entry
const IN_HOLE_DEPTH_THRESHOLD = 0.05; // How far below hole.position.y ball is considered "in"

const FLAG_RADIUS = 0.02, FLAG_HEIGHT = 4;
const FLAG_REBOUND = 0.45, FLAG_GRAZE = 0.85; // A square hit drops at about twice the pace the bare hole takes; harder ones come back out

const PUTTER_BOUNCE_FACTOR = 0.05;
const DEFAULT_BOUNCE_BASE = 0.3;
const CLUB_HEIGHT_BOUNCE_MULTIPLIER = 0.3;
const POWER_BOUNCE_MULTIPLIER = 0.1;

// Turf swallows most of a hard landing but little of a soft one
const TURF_GIVE = 1.7;
const TURF_KICK = 0.5; // Share of a slope's sideways push a bounce picks up; soft ground takes the rest

const PUTTER_GROUND_FRICTION = 0.97;
const SURFACES = Object.freeze({
    fairway: { friction: GROUND_FRICTION, bounce: 1 },
    green: { friction: 0.9, bounce: 0.6 },
    rough: { friction: 0.7, bounce: 0.75 },
    bunker: { friction: 0.45, bounce: 0.25 },
    water: { friction: 0, bounce: 0 }
});

// Rolling out: drag as a share of gravity, so a ball holds on slopes gentler than this
const ROLL_DRAG = Object.freeze({ fairway: 0.18, green: 0.16, rough: 0.42, bunker: 1 });
const ROLL_START_SPEED = 0.09;
const ROLL_MAX_HOP = 0.02; // Bounces lower than this become a roll
const ROLL_LONG = 90; // frames; drag then grows, so a ball on a steep bank still settles
const PUTTER_ROLL_DRAG = 0.0003;

// On soaked ground a ball bounces and runs less; putts are left alone so practised strokes still fit
const WET_BOUNCE = 0.35, WET_FRICTION = 0.12, WET_ROLL = 0.6;

const PUTTER_SPEED_THRESHOLD = 0.006;
const DEFAULT_SPEED_THRESHOLD = 0.02;
const MAX_BOUNCE_COUNT = 70;
const PUTTER_MAX_CONTACTS = 400;
const PUTTER_SLOPE_PULL = 0.4; // Real greens at full pull send missed putts far past the cup
const FLAT = Object.freeze({ x: 0, y: 1, z: 0 });

const PUTTER_MIN_POWER = 0.012;
const PUTTER_POWER_MULTIPLIER = 0.46; // Full power rolls about 30 yards on a flat green
const PUTTER_POWER_CURVE = 1.4; // Above 1 leaves more of the range for short putts

// Forward speed of each club's full shot, set so its full distance on flat turf suits the club
const CLUB_PACE = { driver: 1.118, wood3: 0.996, hybrid: 0.884, iron5: 0.766, iron7: 0.655, iron9: 0.543, pitchingWedge: 0.429, sandWedge: 0.322 };

// Terrain settings
let terrainHeightMap = null;

/** The change wind makes to a flying ball's velocity in one frame; nothing on a calm day */
function windPush(velocity, wind, height) {
    const radians = wind.direction * (Math.PI / 180);
    const shear = Math.min(1.3, Math.max(0.6, (height / WIND_REFERENCE_HEIGHT) ** WIND_SHEAR));
    const speed = wind.speed * WIND_UNITS_PER_MPH * shear;
    const airX = velocity.x - Math.sin(radians) * speed, airZ = velocity.z + Math.cos(radians) * speed;
    const still = Math.hypot(velocity.x, velocity.y, velocity.z) ** WIND_CURVE, rushing = Math.hypot(airX, velocity.y, airZ) ** WIND_CURVE;
    const push = { x: WIND_DRAG * (still * velocity.x - rushing * airX), z: WIND_DRAG * (still * velocity.z - rushing * airZ) };

    const across = Math.hypot(velocity.x, velocity.z);
    if (across < 1e-6) return push;
    const headingX = velocity.x / across, headingZ = velocity.z / across;
    const along = push.x * headingX + push.z * headingZ;
    const extra = along * ((along < 0 ? HEADWIND : TAILWIND) - 1);
    return { x: push.x + headingX * extra, z: push.z + headingZ * extra };
}

// Ball physics state
class BallPhysics {
    constructor(initialPosition, direction, power, club, wind = { direction: 0, speed: 0 }, holePosition = null, spin = { side: 0, back: 0 }, flagIn = false) {
        this.flagIn = flagIn;
        this.flagHit = null; // Speed of a hit on the flagstick in the latest frame
        this.initialPosition = { ...initialPosition };
        this.direction = direction;
        this.power = power;
        this.club = club;
        this.wind = wind;
        this.isInFlight = true;
        this.bite = Math.max(-1, Math.min(1, spin.bite ?? 0));
        this.holePosition = holePosition; // Store hole position for collision detection
        this.inHole = false; // Flag to track if ball is in the hole

        // Calculate initial velocity based on club characteristics and power
        this.velocity = this.calculateInitialVelocity();
        
        // Track bounce count to determine when to stop the ball
        this.bounceCount = 0;
        this.hasLanded = false;

        const usesSpin = club.name !== 'putter';
        this.sidespin = usesSpin ? Math.max(-1, Math.min(1, spin.side ?? 0)) : 0;
        this.backspin = usesSpin ? Math.max(0, Math.min(1, spin.back ?? 0)) : 0;
        this.rollHeading = null;
        this.rolling = 0; // Frames spent rolling out
        this.inWater = false;
        this.treeHit = null; // 'leaves' or 'trunk' once the shot has touched a tree
        this.windVelocity = { x: 0, z: 0 };
        this.impact = null; // {surface, speed} of a landing in the latest frame
    }

    calculateInitialVelocity() {
        // Convert direction to radians
        const dirRadians = this.direction * (Math.PI / 180);

        // Apply progressive power scaling - exponential instead of linear
        // This gives more control for subtle shots
        const powerScale = this.calculatePowerScaling();
        
        // Calculate initial velocity components
        return {
            x: Math.sin(dirRadians) * powerScale.horizontal, // Left/right
            y: powerScale.vertical, // Height - depends on club loft
            z: -Math.cos(dirRadians) * powerScale.horizontal  // Forward
        };
    }

    calculatePowerScaling() {
        // Use a completely linear scaling approach for more predictable shot distances
        // This makes the relationship between power meter and shot distance direct and intuitive
        let baseHorizontalPower;
        let verticalPower;
        
        // CRITICAL FIX: Ensure minimum power is always available
        // This prevents the "can't reach hole" problem at short distances
        
        // Calculate base power using a simpler, more linear relationship
        baseHorizontalPower = this.power * POWER_SCALE_HORIZONTAL_MULTIPLIER + POWER_SCALE_HORIZONTAL_OFFSET; // 0.1 to 0.9 range - always provides some power
        
        // Get club factor with fallback
        const clubFactor = CLUB_PACE[this.club.name] || 0.5;
        
        // Get base vertical power (club loft effect)
        verticalPower = (this.club.name === 'putter') ? 
                        PUTTER_VERTICAL_POWER_MULTIPLIER * this.power : // Nearly flat trajectory for putters
                        DEFAULT_VERTICAL_POWER_OFFSET + (this.power * this.club.height); // Normal loft for other clubs
        
        // Special case for putter - completely different physics for better short game
        if (this.club.name === 'putter') {
            const effectivePower = PUTTER_MIN_POWER + PUTTER_POWER_MULTIPLIER * this.power ** PUTTER_POWER_CURVE;
            
            return { 
                horizontal: effectivePower * Math.sqrt(1 - BITE_PUTT * this.bite),
                vertical: PUTTER_VERTICAL_POWER // Almost no vertical movement for putts
            };
        }
        
        // For all other clubs, use a consistent, scaled approach
        return {
            horizontal: baseHorizontalPower * clubFactor,
            vertical: verticalPower
        };
    }

    calculateDistanceToHole() {
        if (!this.holePosition || !this.initialPosition) {
            return 100 * YARDS_TO_UNITS;
        }

        return Math.sqrt(
            Math.pow(this.initialPosition.x - this.holePosition.x, 2) +
            Math.pow(this.initialPosition.z - this.holePosition.z, 2)
        );
    }

    update(ball, terrain) {
        this.impact = null;
        this.flagHit = null;
        if (!this.isInFlight) return false;

        // Apply gravity
        this.velocity.y -= GRAVITY;

        // Apply air resistance (slows the ball gradually)
        this.velocity.x *= AIR_RESISTANCE;
        this.velocity.y *= AIR_RESISTANCE;
        this.velocity.z *= AIR_RESISTANCE;
        this.windVelocity.x *= AIR_RESISTANCE;
        this.windVelocity.z *= AIR_RESISTANCE;

        const groundHeight = this.getTerrainHeightAt(ball.position.x, ball.position.z, terrain);
        const isInFlight = ball.position.y > groundHeight + BALL_RADIUS + Math.max(AIRBORNE_EPSILON, WIND_MIN_HEIGHT);
        if (isInFlight && !this.hasLanded && this.club.name !== 'putter') {
            const push = windPush(this.velocity, this.wind, ball.position.y - groundHeight);
            this.velocity.x += push.x;
            this.velocity.z += push.z;
            this.windVelocity.x += push.x;
            this.windVelocity.z += push.z;
        }

        if (isInFlight && !this.hasLanded && this.sidespin !== 0) {
            const horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
            if (horizontalSpeed > 0) {
                const rightX = -this.velocity.z / horizontalSpeed;
                const rightZ = this.velocity.x / horizontalSpeed;
                const bend = SIDESPIN_ACCEL * this.sidespin * horizontalSpeed;
                this.velocity.x += rightX * bend;
                this.velocity.z += rightZ * bend;
            }
            this.sidespin *= SIDESPIN_DECAY;
        }

        // Update ball position
        const from = { x: ball.position.x, y: ball.position.y, z: ball.position.z };
        ball.position.x += this.velocity.x;
        ball.position.y += this.velocity.y;
        ball.position.z += this.velocity.z;
        if (terrain?.trees && !this.inHole) this.hitTrees(from, ball.position, terrain.trees);

        if (this.flagIn && this.holePosition && !this.inHole) this.hitFlag(from, ball.position);

        const waterLevel = terrain?.getWaterLevelAt?.(ball.position.x, ball.position.z) ?? null;
        if (waterLevel !== null && ball.position.y - BALL_RADIUS <= waterLevel && !this.inHole) {
            ball.position.y = waterLevel;
            this.inWater = true;
            this.isInFlight = false;
            this.velocity = { x: 0, y: 0, z: 0 };
            return false;
        }

        // Get terrain height at current position - this is key for the hills collision
        const terrainHeight = this.getTerrainHeightAt(ball.position.x, ball.position.z, terrain);

        // Check if the ball is near the hole - improved hole detection
        if (this.holePosition) {
            const dx = ball.position.x - this.holePosition.x;
            const dz = ball.position.z - this.holePosition.z;
            const distanceToHoleSquared = dx * dx + dz * dz;
            const speed = Math.sqrt(
                this.velocity.x * this.velocity.x +
                this.velocity.y * this.velocity.y +
                this.velocity.z * this.velocity.z
            );
            
            // Ball radius is 0.1, hole radius is 0.15
            // If ball is over the hole and slow enough, it should fall in
            // Once caught it stays caught, even if it drifts past the edge while sinking
            if (this.inHole || (distanceToHoleSquared < HOLE_RADIUS_SQUARED && speed < HOLE_ENTRY_SPEED_THRESHOLD && ball.position.y <= this.holePosition.y + HOLE_VERTICAL_TOLERANCE)) {
                // Ball is in hole! Slowly lower it
                this.inHole = true;
                this.velocity.x *= 0.5;
                this.velocity.z *= 0.5;
                this.velocity.y = -0.01; // Slow descent into hole
                
                // If ball is below hole level, shot is complete
                if (ball.position.y < this.holePosition.y - IN_HOLE_DEPTH_THRESHOLD) {
                    this.isInFlight = false;
                    return false; // Shot complete
                }
                
                return true; // Continue falling into hole
            }
        }

        if (this.rolling && !this.inHole) return this.roll(ball, terrain);

        // Check ground collision with terrain height
        if (ball.position.y < terrainHeight + BALL_RADIUS && !this.inHole) { // BALL_RADIUS is ball radius
            // Position ball on the ground
            ball.position.y = terrainHeight + BALL_RADIUS;
            
            // Bounce with friction - more realistic bounce physics
            // Reduced bounce for putting or when using less lofted clubs
            const surface = SURFACES[terrain?.getSurfaceAt?.(ball.position.x, ball.position.z)] ?? SURFACES.fairway;
            let bounceFactor;
            if (this.club.name === 'putter') {
                bounceFactor = PUTTER_BOUNCE_FACTOR; // Even less bounce for putting
            } else {
                // More lofted clubs and higher power give more bounce
                bounceFactor = DEFAULT_BOUNCE_BASE + (this.club.height * CLUB_HEIGHT_BOUNCE_MULTIPLIER) + (this.power * POWER_BOUNCE_MULTIPLIER);
                bounceFactor *= surface.bounce * (1 - WET_BOUNCE * (terrain?.wetness ?? 0));
            }
            
            // Apply greater friction based on club and surface
            let frictionFactor;
            if (this.club.name === 'putter') {
                frictionFactor = PUTTER_GROUND_FRICTION; // Less friction for putts to roll longer
            } else {
                frictionFactor = surface.friction * (1 - WET_FRICTION * (terrain?.wetness ?? 0));
            }
            
            const normal = terrain?.getNormalAt?.(ball.position.x, ball.position.z) ?? FLAT;
            if (this.club.name !== 'putter') {
                const impact = Math.max(0, -(this.velocity.x * normal.x + this.velocity.y * normal.y + this.velocity.z * normal.z));
                bounceFactor /= 1 + TURF_GIVE * impact;
                this.impact = { surface: terrain?.getSurfaceAt?.(ball.position.x, ball.position.z) ?? 'fairway', speed: impact };
            }
            const slope = this.bounceOff(normal, bounceFactor, frictionFactor);
            if (!this.hasLanded) {
                this.hasLanded = true;
                this.applyLandingSpin(terrain?.getSurfaceAt?.(ball.position.x, ball.position.z));
            }
            this.dampSidewaysVelocity();
            const pull = this.club.name === 'putter' ? PUTTER_SLOPE_PULL : TURF_KICK;
            this.applySlope({ x: slope.x * pull, z: slope.z * pull });
            
            // Track bounces to determine when to stop
            this.bounceCount++;
            
            // Stop the ball if moving too slowly (varies by club and count of bounces)
            // This allows putts to roll longer and wedge shots to stop quicker
            const speedThreshold = (this.club.name === 'putter') ? PUTTER_SPEED_THRESHOLD : DEFAULT_SPEED_THRESHOLD;
            const speed = Math.sqrt(
                this.velocity.x * this.velocity.x +
                this.velocity.y * this.velocity.y +
                this.velocity.z * this.velocity.z
            );
            
            // Stop if the ball is moving very slowly or has bounced multiple times
            const isSpent = speed < speedThreshold || this.bounceCount > (this.club.name === 'putter' ? PUTTER_MAX_CONTACTS : MAX_BOUNCE_COUNT);
            const isRolling = this.club.name !== 'putter' && Math.abs(this.velocity.y) < ROLL_MAX_HOP && Math.hypot(this.velocity.x, this.velocity.z) < ROLL_START_SPEED;
            if (isSpent || isRolling) this.rolling = 1;
        }
        
        return true; // Ball is still moving
    }

    /**
     * Rolls out to a stop with steady drag instead of freezing the ball
     * @returns {boolean} False once it is at rest
     */
    roll(ball, terrain) {
        const { x, z } = ball.position;
        ball.position.y = this.getTerrainHeightAt(x, z, terrain) + BALL_RADIUS;
        this.velocity.y = 0;
        this.rolling++;

        let drag = PUTTER_ROLL_DRAG;
        if (this.club.name !== 'putter') {
            const surface = terrain?.getSurfaceAt?.(x, z);
            drag = GRAVITY * (ROLL_DRAG[surface] ?? ROLL_DRAG.fairway) * Math.max(1, this.rolling / ROLL_LONG) * (1 + WET_ROLL * (terrain?.wetness ?? 0)) * (1 + this.bite * (this.bite > 0 ? BITE_DRAG : ROLL_GLIDE));
            const normal = terrain?.getNormalAt?.(x, z) ?? FLAT;
            this.velocity.x += GRAVITY * normal.x * normal.y;
            this.velocity.z += GRAVITY * normal.z * normal.y;
        }
        const speed = Math.hypot(this.velocity.x, this.velocity.z);
        if (speed <= drag) {
            this.isInFlight = false;
            this.velocity = { x: 0, y: 0, z: 0 };
            return false;
        }
        this.velocity.x *= 1 - drag / speed;
        this.velocity.z *= 1 - drag / speed;
        return true;
    }

    /**
     * Bounces off the ground, keeping the sideways push of a slope apart from the shot's own line
     * @returns {Object} {x, z} velocity the slope adds; zero on flat ground
     */
    bounceOff(normal, bounce, friction) {
        const { x, y, z } = this.velocity;
        const into = Math.min(0, x * normal.x + y * normal.y + z * normal.z);
        const along = (value, n) => (value - into * n) * friction - into * bounce * n;
        const bounced = { x: along(x, normal.x), y: along(y, normal.y), z: along(z, normal.z) };
        this.velocity = { x: x * friction, y: bounced.y, z: z * friction };
        return { x: bounced.x - this.velocity.x, z: bounced.z - this.velocity.z };
    }

    hitTrees(from, position, trees) {
        const hit = trees.collide(from, position, this.velocity, BALL_RADIUS);
        if (!hit) return;

        if (this.treeHit !== 'trunk') this.treeHit = hit;
        this.sidespin = 0;
        if (hit !== 'trunk') return;
        this.setNewLine();
    }

    /** Meets the flagstick anywhere along this frame's path: a square hit nearly stops the ball, a graze turns it */
    hitFlag(from, position) {
        const { x, y, z } = this.holePosition, reach = FLAG_RADIUS + BALL_RADIUS;
        const startX = from.x - x, startZ = from.z - z, moveX = position.x - from.x, moveZ = position.z - from.z;
        const a = moveX * moveX + moveZ * moveZ, b = startX * moveX + startZ * moveZ, c = startX * startX + startZ * startZ - reach * reach;
        if (a < 1e-12 || b >= 0) return; // Moving away, or straight down beside it
        const inside = b * b - a * c;
        if (inside < 0) return;
        const t = Math.max(0, (-b - Math.sqrt(inside)) / a);
        const height = from.y + (position.y - from.y) * t;
        if (t > 1 || height > y + FLAG_HEIGHT + BALL_RADIUS) return;

        const hitX = startX + moveX * t, hitZ = startZ + moveZ * t, length = Math.hypot(hitX, hitZ) || 1;
        const normalX = hitX / length, normalZ = hitZ / length;
        const into = this.velocity.x * normalX + this.velocity.z * normalZ;
        if (into >= 0) return;
        this.flagHit = -into;
        this.velocity.x = (this.velocity.x - into * normalX) * FLAG_GRAZE - into * FLAG_REBOUND * normalX;
        this.velocity.z = (this.velocity.z - into * normalZ) * FLAG_GRAZE - into * FLAG_REBOUND * normalZ;
        position.x = x + hitX;
        position.y = height;
        position.z = z + hitZ;
        this.setNewLine();
    }

    /** After striking something the ball has a new line; without this, side damping pulls it back toward the old one */
    setNewLine() {
        this.sidespin = 0;
        this.windVelocity = { x: 0, z: 0 };
        const speed = Math.hypot(this.velocity.x, this.velocity.z);
        if (speed > 1e-6) this.rollHeading = { x: this.velocity.x / speed, z: this.velocity.z / speed };
    }

    applySlope({ x, z }) {
        if (Math.abs(x) + Math.abs(z) < 1e-9) return;

        this.velocity.x += x;
        this.velocity.z += z;
        const speed = Math.hypot(this.velocity.x, this.velocity.z);
        // The ball now rolls along its new line, so side damping must not pull it back to the old one
        if (speed > 1e-6) this.rollHeading = { x: this.velocity.x / speed, z: this.velocity.z / speed };
    }

    applyLandingSpin(surface) {
        const horizontalSpeed = Math.hypot(this.velocity.x, this.velocity.z);
        if (horizontalSpeed === 0) return;

        let headingX = this.velocity.x - this.windVelocity.x;
        let headingZ = this.velocity.z - this.windVelocity.z;
        let headingLength = Math.hypot(headingX, headingZ);
        if (headingLength < 1e-6) {
            const dirRadians = this.direction * (Math.PI / 180);
            headingX = Math.sin(dirRadians);
            headingZ = -Math.cos(dirRadians);
            headingLength = 1;
        }
        this.rollHeading = { x: headingX / headingLength, z: headingZ / headingLength };
        const rightX = -this.rollHeading.z;
        const rightZ = this.rollHeading.x;
        const kick = LANDING_KICK * this.sidespin * horizontalSpeed;
        const grip = BITE_GRIP[surface] ?? BITE_GRIP.fairway;
        const chosen = this.club.name === 'putter' ? 0 : this.bite > 0 ? -this.bite * grip * (BITE_CHECK + BITE_LOFT_CHECK * this.backspin) : -this.bite * ROLL_KEEP;
        const check = 1 - BACKSPIN_CHECK * this.backspin + chosen;

        this.velocity.x = this.velocity.x * check + rightX * kick;
        this.velocity.z = this.velocity.z * check + rightZ * kick;
        this.sidespin = 0;
    }

    dampSidewaysVelocity() {
        let lineX;
        let lineZ;
        if (this.rollHeading) {
            lineX = this.rollHeading.x;
            lineZ = this.rollHeading.z;
        } else {
            const dirRadians = this.direction * (Math.PI / 180);
            lineX = Math.sin(dirRadians);
            lineZ = -Math.cos(dirRadians);
        }
        const along = this.velocity.x * lineX + this.velocity.z * lineZ;
        const sidewaysX = this.velocity.x - along * lineX;
        const sidewaysZ = this.velocity.z - along * lineZ;
        this.velocity.x = along * lineX + sidewaysX * SIDEWAYS_GROUND_DAMPING;
        this.velocity.z = along * lineZ + sidewaysZ * SIDEWAYS_GROUND_DAMPING;
    }

    getTerrainHeightAt(x, z, terrain) {
        return typeof terrain?.getHeightAt === 'function' ? terrain.getHeightAt(x, z) : 0;
    }
}

// Export the necessary functions and classes
export { BallPhysics, CLUB_PACE, YARDS_TO_UNITS, GRAVITY, AIR_RESISTANCE, GROUND_FRICTION, HOLE_RADIUS };
