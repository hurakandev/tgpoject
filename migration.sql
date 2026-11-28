-- CreateTable
CREATE TABLE `users` (
    `id` VARCHAR(191) NOT NULL,
    `telegramId` VARCHAR(191) NULL,
    `nickname` VARCHAR(191) NOT NULL,
    `username` VARCHAR(191) NULL,
    `cfProfileId` VARCHAR(191) NULL,
    `elo5` INTEGER NOT NULL DEFAULT 800,
    `elo1` INTEGER NOT NULL DEFAULT 800,
    `bestElo5` INTEGER NOT NULL DEFAULT 800,
    `bestElo1` INTEGER NOT NULL DEFAULT 800,
    `role` VARCHAR(191) NOT NULL DEFAULT 'PLAYER',
    `createdAt` BIGINT NOT NULL,
    `lastSeenAt` BIGINT NOT NULL,
    `isBot` BOOLEAN NOT NULL DEFAULT false,
    `stats` JSON NOT NULL,
    `cooldownUntil` BIGINT NOT NULL DEFAULT 0,
    `acceptMisses` JSON NOT NULL,
    `karma` JSON NOT NULL,

    UNIQUE INDEX `users_telegramId_key`(`telegramId`),
    UNIQUE INDEX `users_nickname_key`(`nickname`),
    UNIQUE INDEX `users_cfProfileId_key`(`cfProfileId`),
    INDEX `users_role_idx`(`role`),
    INDEX `users_lastSeenAt_idx`(`lastSeenAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sessions` (
    `id` VARCHAR(191) NOT NULL,
    `tokenHash` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `createdAt` BIGINT NOT NULL,
    `expiresAt` BIGINT NOT NULL,

    UNIQUE INDEX `sessions_tokenHash_key`(`tokenHash`),
    INDEX `sessions_userId_idx`(`userId`),
    INDEX `sessions_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `login_links` (
    `id` VARCHAR(191) NOT NULL,
    `code` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `createdAt` BIGINT NOT NULL,
    `expiresAt` BIGINT NOT NULL,
    `userId` VARCHAR(191) NULL,

    INDEX `login_links_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `queue_entries` (
    `id` VARCHAR(191) NOT NULL,
    `mode` VARCHAR(191) NOT NULL,
    `userIds` JSON NOT NULL,
    `joinedAt` BIGINT NOT NULL,
    `priority` BOOLEAN NOT NULL DEFAULT false,

    INDEX `queue_entries_mode_idx`(`mode`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `matches` (
    `id` VARCHAR(191) NOT NULL,
    `mode` VARCHAR(191) NOT NULL,
    `phase` VARCHAR(191) NOT NULL,
    `createdAt` BIGINT NOT NULL,
    `phaseStartedAt` BIGINT NOT NULL,
    `phaseEndsAt` BIGINT NULL,
    `players` JSON NOT NULL,
    `maps` JSON NOT NULL,
    `bans` JSON NOT NULL,
    `pickedMap` VARCHAR(191) NULL,
    `hostUserId` VARCHAR(191) NOT NULL,
    `hostAttempt` INTEGER NOT NULL DEFAULT 0,
    `roomCode` VARCHAR(191) NULL,
    `roomCodeHistory` JSON NOT NULL,
    `submissions` JSON NOT NULL,
    `outcome` JSON NULL,
    `chat` JSON NOT NULL,
    `watchdogWarned` BOOLEAN NOT NULL DEFAULT false,
    `cancelReason` VARCHAR(191) NULL,
    `adminNote` VARCHAR(191) NULL,
    `parties` JSON NOT NULL,
    `botPlan` JSON NULL,

    INDEX `matches_phase_idx`(`phase`),
    INDEX `matches_phaseStartedAt_idx`(`phaseStartedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `bot_messages` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `telegramId` VARCHAR(191) NULL,
    `kind` VARCHAR(191) NOT NULL,
    `text` TEXT NOT NULL,
    `buttons` JSON NOT NULL,
    `createdAt` BIGINT NOT NULL,
    `pressed` BOOLEAN NOT NULL DEFAULT false,

    INDEX `bot_messages_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `friend_requests` (
    `id` VARCHAR(191) NOT NULL,
    `fromUserId` VARCHAR(191) NOT NULL,
    `toUserId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'PENDING',
    `createdAt` BIGINT NOT NULL,
    `decidedAt` BIGINT NULL,

    INDEX `friend_requests_toUserId_status_idx`(`toUserId`, `status`),
    UNIQUE INDEX `friend_requests_fromUserId_toUserId_key`(`fromUserId`, `toUserId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `friendships` (
    `id` VARCHAR(191) NOT NULL,
    `aId` VARCHAR(191) NOT NULL,
    `bId` VARCHAR(191) NOT NULL,
    `createdAt` BIGINT NOT NULL,

    INDEX `friendships_bId_idx`(`bId`),
    UNIQUE INDEX `friendships_aId_bId_key`(`aId`, `bId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `direct_messages` (
    `id` VARCHAR(191) NOT NULL,
    `fromUserId` VARCHAR(191) NOT NULL,
    `toUserId` VARCHAR(191) NOT NULL,
    `text` TEXT NOT NULL,
    `createdAt` BIGINT NOT NULL,
    `readAt` BIGINT NULL,

    INDEX `direct_messages_fromUserId_toUserId_createdAt_idx`(`fromUserId`, `toUserId`, `createdAt`),
    INDEX `direct_messages_toUserId_readAt_idx`(`toUserId`, `readAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `karma_ratings` (
    `id` VARCHAR(191) NOT NULL,
    `matchId` VARCHAR(191) NOT NULL,
    `raterId` VARCHAR(191) NOT NULL,
    `targetId` VARCHAR(191) NOT NULL,
    `value` INTEGER NOT NULL,
    `createdAt` BIGINT NOT NULL,

    INDEX `karma_ratings_targetId_createdAt_idx`(`targetId`, `createdAt`),
    INDEX `karma_ratings_raterId_targetId_createdAt_idx`(`raterId`, `targetId`, `createdAt`),
    UNIQUE INDEX `karma_ratings_matchId_raterId_targetId_key`(`matchId`, `raterId`, `targetId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `uploads` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `matchId` VARCHAR(191) NULL,
    `kind` VARCHAR(191) NOT NULL,
    `filename` VARCHAR(191) NOT NULL,
    `storedName` VARCHAR(191) NOT NULL,
    `mime` VARCHAR(191) NOT NULL,
    `size` INTEGER NOT NULL,
    `sha256` VARCHAR(191) NOT NULL,
    `phash` VARCHAR(191) NOT NULL,
    `createdAt` BIGINT NOT NULL,
    `deletedAt` BIGINT NULL,

    UNIQUE INDEX `uploads_storedName_key`(`storedName`),
    INDEX `uploads_sha256_idx`(`sha256`),
    INDEX `uploads_phash_idx`(`phash`),
    INDEX `uploads_matchId_idx`(`matchId`),
    INDEX `uploads_deletedAt_idx`(`deletedAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tournaments` (
    `id` VARCHAR(191) NOT NULL,
    `title` VARCHAR(191) NOT NULL,
    `mode` VARCHAR(191) NOT NULL,
    `format` VARCHAR(191) NOT NULL DEFAULT 'ROUND_ROBIN',
    `capacity` INTEGER NOT NULL,
    `prizeAmount` INTEGER NOT NULL DEFAULT 0,
    `prizeType` VARCHAR(191) NOT NULL DEFAULT 'NONE',
    `prizeText` TEXT NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'DRAFT',
    `startsAt` BIGINT NOT NULL,
    `createdBy` VARCHAR(191) NOT NULL,
    `createdAt` BIGINT NOT NULL,
    `finishedAt` BIGINT NULL,

    INDEX `tournaments_status_startsAt_idx`(`status`, `startsAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tournament_entries` (
    `id` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `nickname` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'CONFIRMED',
    `registeredAt` BIGINT NOT NULL,
    `place` INTEGER NULL,

    INDEX `tournament_entries_tournamentId_registeredAt_idx`(`tournamentId`, `registeredAt`),
    UNIQUE INDEX `tournament_entries_tournamentId_userId_key`(`tournamentId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `tournament_matches` (
    `id` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `round` INTEGER NOT NULL,
    `position` INTEGER NOT NULL,
    `aUserId` VARCHAR(191) NULL,
    `bUserId` VARCHAR(191) NULL,
    `scoreA` INTEGER NULL,
    `scoreB` INTEGER NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'SCHEDULED',
    `reportedBy` VARCHAR(191) NULL,
    `reportedAt` BIGINT NULL,

    INDEX `tournament_matches_tournamentId_status_idx`(`tournamentId`, `status`),
    UNIQUE INDEX `tournament_matches_tournamentId_round_position_key`(`tournamentId`, `round`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sanctions` (
    `id` VARCHAR(191) NOT NULL,
    `userId` VARCHAR(191) NOT NULL,
    `level` VARCHAR(191) NOT NULL,
    `reason` TEXT NOT NULL,
    `issuedBy` VARCHAR(191) NOT NULL,
    `startsAt` BIGINT NOT NULL,
    `expiresAt` BIGINT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'ACTIVE',
    `liftedBy` VARCHAR(191) NULL,

    INDEX `sanctions_userId_status_idx`(`userId`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_log` (
    `id` VARCHAR(191) NOT NULL,
    `actorId` VARCHAR(191) NOT NULL,
    `action` VARCHAR(191) NOT NULL,
    `targetType` VARCHAR(191) NOT NULL,
    `targetId` VARCHAR(191) NOT NULL,
    `reason` TEXT NOT NULL,
    `meta` JSON NOT NULL,
    `createdAt` BIGINT NOT NULL,

    INDEX `audit_log_createdAt_idx`(`createdAt`),
    INDEX `audit_log_targetType_targetId_idx`(`targetType`, `targetId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

