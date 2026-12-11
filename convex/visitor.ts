import { v } from 'convex/values';
import { internalMutation } from './_generated/server';
import { DEMO_HOSPITALS, seedHospitalStructure } from './demo';
import { PLATFORM_ADMIN_EMAIL, ensureOrganization, seedOrgMember } from './testing/e2e';
import { ensureUserByEmail } from './lib/users';
import { authz } from './authz';

/** Shared account used by "Testar o IstmoMed" (no Google login). */
export const VISITOR_EMAIL = 'visitante@istmomed.example.com';

/** Test hospital the visitor enters. Set VISITOR_HOSPITAL_SLUG to use another one. */
function visitorHospitalSlug() {
  return process.env.VISITOR_HOSPITAL_SLUG?.trim() || 'hospital-blooma';
}

/**
 * Makes sure the visitor account exists and is a member (not admin) of the test hospital, so it
 * can use Enfermagem and Farmácia but cannot change sectors and beds. Creates the hospital with
 * its demo sectors and beds if it does not exist yet.
 */
export const ensureVisitor = internalMutation({
  args: {},
  returns: v.id('users'),
  handler: async (ctx) => {
    const { user: platformUser } = await ensureUserByEmail(
      ctx,
      PLATFORM_ADMIN_EMAIL,
      'Platform Admin'
    );
    // A brand-new deployment has no roles yet: the internal account that creates the test
    // hospital needs the platform admin role (nobody can sign in with this account).
    if (!(await authz.hasRole(ctx, platformUser._id, 'platform_admin'))) {
      await authz.assignRole(ctx, platformUser._id, 'platform_admin');
    }
    const slug = visitorHospitalSlug();
    const demo = DEMO_HOSPITALS.find((hospital) => hospital.slug === slug);
    const organizationId = await ensureOrganization(
      ctx,
      platformUser._id,
      demo?.name ?? 'Hospital Blooma',
      slug
    );
    const { user: visitor } = await ensureUserByEmail(ctx, VISITOR_EMAIL, 'Visitante');
    await seedOrgMember(ctx, platformUser._id, organizationId, visitor._id, 'member');
    if (demo) {
      // Only adds sectors and beds when the hospital has none.
      await seedHospitalStructure(ctx, organizationId, { ...demo, requests: [] }, visitor._id);
    }
    return visitor._id;
  },
});
