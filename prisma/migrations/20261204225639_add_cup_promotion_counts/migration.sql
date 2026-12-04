-- AlterEnum
ALTER TYPE "CupAssignmentStrategy" ADD VALUE 'GROUP_POSITION_WITH_PROMOTION';

-- AlterTable
ALTER TABLE "TournamentConfig" ADD COLUMN     "cupPromotionCounts" INTEGER[] DEFAULT ARRAY[]::INTEGER[];
