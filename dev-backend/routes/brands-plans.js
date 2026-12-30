const express = require('express');
const { revenueOrderWhere } = require('../utils/revenueOrders');
const invoiceScheduler = require('../services/invoiceScheduler');
const router = express.Router();
const { Brand, Restaurant, User, EntityPlan, EntityPlanRestaurant, EntityPlanPrice, Order, Invoice, InvoiceItem } = require('../models');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { requireBrandModule } = require('../middleware/requireModule');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const bcrypt = require('bcrypt');
const { deleteOldImages } = require('../utils/imageProcessor');

// brand subscription/plans/plan-restaurants/prices/revenue/invoice-preview/generate-invoices/subscriptions list/sales-trend
// split from brands.js (2026-05-03)

router.get('/:id/subscription', authenticateToken, requireBrandModule('brand_subscriptions'), async (req, res) => {
  try {
    const { id } = req.params;
    console.log(`📋 GET /api/brands/${id}/subscription - User: ${req.user.email}`);

    const brand = await Brand.findByPk(id);
    if (!brand) {
      return res.status(404).json({ success: false, error: { message: 'Brand not found', code: 'NOT_FOUND' } });
    }

    // Check access permissions
    if (req.user.role !== 'System Admin' && brand.owner_id !== req.user.id) {
      return res.status(403).json({ success: false, error: { message: 'Access denied to this brand', code: 'FORBIDDEN' } });
    }

    res.json({
      success: true,
      data: {
        subscription_status: brand.subscription_status,
        subscription_start: brand.subscription_start,
        subscription_end: brand.subscription_end,
        plan_type: brand.plan_type
      }
    });
  } catch (error) {
    console.error('Error fetching brand subscription:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to fetch subscription info', code: 'INTERNAL_ERROR' } });
  }
});

// Update subscription info for a brand (System Admin only)
router.put('/:id/subscription', authenticateToken, requireRole('System Admin'), async (req, res) => {
  try {
    const { id } = req.params;
    console.log(`📋 PUT /api/brands/${id}/subscription - User: ${req.user.email}`);

    const brand = await Brand.findByPk(id);
    if (!brand) {
      return res.status(404).json({ success: false, error: { message: 'Brand not found', code: 'NOT_FOUND' } });
    }

    const { subscription_status, subscription_start, subscription_end, plan_type } = req.body;

    if (subscription_status) {
      // When restoring from suspended/overdue to active, clear grace period
      if (['active', 'trial'].includes(subscription_status) && ['suspended', 'overdue'].includes(brand.subscription_status)) {
        brand.grace_period_start = null;
      }
      brand.subscription_status = subscription_status;
    }
    if (subscription_start !== undefined) {
      brand.subscription_start = subscription_start;
    }
    if (subscription_end !== undefined) {
      brand.subscription_end = subscription_end;
    }
    if (plan_type !== undefined) {
      brand.plan_type = plan_type;
    }

    await brand.save();
    console.log(`✓ Brand subscription updated: ${brand.name}`);

    res.json({
      success: true,
      message: 'Subscription info updated successfully',
      data: {
        subscription_status: brand.subscription_status,
        subscription_start: brand.subscription_start,
        subscription_end: brand.subscription_end,
        plan_type: brand.plan_type
      }
    });
  } catch (error) {
    console.error('Error updating brand subscription:', error);
    res.status(500).json({ success: false, error: { message: 'Failed to update subscription info', code: 'INTERNAL_ERROR' } });
  }
});

// ============================================
// Brand Plans APIs (EntityPlan CRUD)
// ============================================

// Helper: verify brand access
async function verifyBrandAccess(req, brandId) {
  const brand = await Brand.findByPk(brandId);
  if (!brand) return { error: 'Brand not found', status: 404 };

  if (req.user.role === 'System Admin') return { brand };
  if ((req.user.role === 'Brand General' || req.user.role === 'Brand Manager') &&
      (brand.owner_id === req.user.id || req.user.brand_id === brand.id)) {
    return { brand };
  }
  return { error: 'Access denied', status: 403 };
}

// GET /api/brands/:id/plans - Get all plans for a brand
router.get('/:id/plans', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const plans = await EntityPlan.findAll({
      where: { entity_type: 'brand', entity_id: id },
      include: [{
        model: EntityPlanRestaurant,
        as: 'planRestaurants',
        include: [{
          model: Restaurant,
          as: 'restaurant',
          attributes: ['id', 'name', 'status']
        }]
      }, {
        model: EntityPlanPrice,
        as: 'prices'
      }, {
        // Phase 2-F: reverse lookup to originating contracts
        model: require('../models').ContractPlan, as: 'contractLinks', required: false,
        include: [{
          model: require('../models').Contract, as: 'contract',
          attributes: ['id', 'contract_number', 'stage', 'start_date', 'end_date', 'applicant_company_name']
        }]
      }],
      order: [['createdAt', 'DESC']]
    });

    res.json({ success: true, data: plans });
  } catch (error) {
    console.error('Error fetching brand plans:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch plans' });
  }
});

// GET /api/brands/:id/plans/:planId - Get single plan detail
router.get('/:id/plans/:planId', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const plan = await EntityPlan.findOne({
      where: { id: planId, entity_type: 'brand', entity_id: id },
      include: [{
        model: EntityPlanRestaurant,
        as: 'planRestaurants',
        include: [{
          model: Restaurant,
          as: 'restaurant',
          attributes: ['id', 'name', 'status', 'address']
        }]
      }, {
        model: EntityPlanPrice,
        as: 'prices'
      }, {
        // Phase 2-F: reverse lookup to originating contracts
        model: require('../models').ContractPlan, as: 'contractLinks', required: false,
        include: [{
          model: require('../models').Contract, as: 'contract',
          attributes: ['id', 'contract_number', 'stage', 'start_date', 'end_date', 'applicant_company_name']
        }]
      }]
    });

    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    res.json({ success: true, data: plan });
  } catch (error) {
    console.error('Error fetching brand plan:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch plan' });
  }
});

// POST /api/brands/:id/plans - Create a new plan
router.post('/:id/plans', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const {
      name, description,
      auto_generate, currency,
      category, is_popular, features, included_modules,
      menu_item_limit, order_limit, staff_limit,
      charge_type, percentage_value, revenue_base, billing_day,
      currency_prices
    } = req.body;

    if (!name) return res.status(400).json({ success: false, message: 'Plan name is required' });

    // Validate billing_day: -1 (end of month), 1-28, or null/empty
    if (billing_day != null && billing_day !== '' && billing_day !== -1 && (billing_day < 1 || billing_day > 28)) {
      return res.status(400).json({ success: false, message: 'Billing day must be 1-28 or -1 (end of month)' });
    }

    // Validate plan currency against system supported currencies
    const planCurrency = currency || access.brand.currency || 'MYR';
    const SystemSettings = require('../models/SystemSettings');
    const sysCurrSetting = await SystemSettings.findOne({ where: { setting_key: 'supported_currencies' } });
    const systemCurrencies = sysCurrSetting?.setting_value || ['USD', 'MYR', 'KRW'];
    if (!systemCurrencies.includes(planCurrency)) {
      return res.status(400).json({ success: false, message: `Currency ${planCurrency} is not supported by the system` });
    }

    const plan = await EntityPlan.create({
      entity_type: 'brand',
      entity_id: id,
      name,
      description: description || null,
      charge_type: charge_type || 'fixed',
      percentage_value: charge_type === 'percentage' ? (percentage_value || 0) : 0,
      revenue_base: charge_type === 'percentage' ? (revenue_base || 'previous_month') : 'previous_month',
      billing_day: billing_day != null && billing_day !== '' ? parseInt(billing_day) : null,
      auto_generate: auto_generate !== undefined ? auto_generate : true,
      currency: planCurrency,
      category: category || 'custom',
      is_popular: is_popular || false,
      features: features || [],
      included_modules: included_modules || [],
      menu_item_limit: menu_item_limit !== undefined ? menu_item_limit : -1,
      order_limit: order_limit !== undefined ? order_limit : -1,
      staff_limit: staff_limit !== undefined ? staff_limit : -1,
      created_by: req.user.id
    });

    // Save multi-currency prices if provided
    if (currency_prices && typeof currency_prices === 'object') {
      for (const [currCode, prices] of Object.entries(currency_prices)) {
        if (prices.monthly_price > 0 || prices.annual_price > 0) {
          await EntityPlanPrice.create({
            entity_plan_id: plan.id,
            currency: currCode,
            monthly_price: prices.monthly_price || 0,
            annual_price: prices.annual_price || 0,
            is_active: true
          });
        }
      }
    }

    // Fetch with associations for response
    const created = await EntityPlan.findByPk(plan.id, {
      include: [{
        model: EntityPlanRestaurant,
        as: 'planRestaurants',
        include: [{ model: Restaurant, as: 'restaurant', attributes: ['id', 'name', 'status'] }]
      }, {
        model: EntityPlanPrice,
        as: 'prices'
      }]
    });

    res.status(201).json({ success: true, data: created });
  } catch (error) {
    console.error('Error creating brand plan:', error);
    res.status(500).json({ success: false, message: 'Failed to create plan' });
  }
});

// PUT /api/brands/:id/plans/:planId - Update a plan
router.put('/:id/plans/:planId', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const plan = await EntityPlan.findOne({
      where: { id: planId, entity_type: 'brand', entity_id: id }
    });
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    const {
      name, description,
      auto_generate, currency, is_active,
      category, is_popular, features, included_modules,
      menu_item_limit, order_limit, staff_limit,
      charge_type, percentage_value, revenue_base, billing_day
    } = req.body;

    await plan.update({
      name: name !== undefined ? name : plan.name,
      description: description !== undefined ? description : plan.description,
      charge_type: charge_type !== undefined ? charge_type : plan.charge_type,
      percentage_value: percentage_value !== undefined ? percentage_value : plan.percentage_value,
      revenue_base: revenue_base !== undefined ? revenue_base : plan.revenue_base,
      billing_day: billing_day !== undefined ? billing_day : plan.billing_day,
      auto_generate: auto_generate !== undefined ? auto_generate : plan.auto_generate,
      currency: currency !== undefined ? currency : plan.currency,
      is_active: is_active !== undefined ? is_active : plan.is_active,
      category: category !== undefined ? category : plan.category,
      is_popular: is_popular !== undefined ? is_popular : plan.is_popular,
      features: features !== undefined ? features : plan.features,
      included_modules: included_modules !== undefined ? included_modules : plan.included_modules,
      menu_item_limit: menu_item_limit !== undefined ? menu_item_limit : plan.menu_item_limit,
      order_limit: order_limit !== undefined ? order_limit : plan.order_limit,
      staff_limit: staff_limit !== undefined ? staff_limit : plan.staff_limit
    });

    const updated = await EntityPlan.findByPk(planId, {
      include: [{
        model: EntityPlanRestaurant,
        as: 'planRestaurants',
        include: [{
          model: Restaurant,
          as: 'restaurant',
          attributes: ['id', 'name', 'status']
        }]
      }, {
        model: EntityPlanPrice,
        as: 'prices'
      }]
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    console.error('Error updating brand plan:', error);
    res.status(500).json({ success: false, message: 'Failed to update plan' });
  }
});

// DELETE /api/brands/:id/plans/:planId - Delete a plan
router.delete('/:id/plans/:planId', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const plan = await EntityPlan.findOne({
      where: { id: planId, entity_type: 'brand', entity_id: id },
      include: [{ model: EntityPlanRestaurant, as: 'planRestaurants' }]
    });
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    // Check if plan has active restaurant assignments
    const activeAssignments = plan.planRestaurants.filter(pr => pr.is_active);
    if (activeAssignments.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete plan with ${activeAssignments.length} active restaurant(s). Please unassign restaurants first.`
      });
    }

    // Phase 2-F: protect plans attached to open contracts.
    const { ContractPlan } = require('../models');
    const openContractLink = await ContractPlan.count({ where: { entity_plan_id: planId, end_at: null } });
    if (openContractLink > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete plan attached to ${openContractLink} open contract(s). Renew or terminate the contract first.`
      });
    }

    // Remove all assignments and prices then delete plan
    await EntityPlanRestaurant.destroy({ where: { entity_plan_id: planId } });
    await EntityPlanPrice.destroy({ where: { entity_plan_id: planId } });
    await plan.destroy();

    res.json({ success: true, message: 'Plan deleted successfully' });
  } catch (error) {
    console.error('Error deleting brand plan:', error);
    res.status(500).json({ success: false, message: 'Failed to delete plan' });
  }
});

// ============================================
// Brand Plan - Restaurant Assignment APIs
// ============================================

// GET /api/brands/:id/plans/:planId/restaurants - Get restaurants assigned to a plan
router.get('/:id/plans/:planId/restaurants', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const assignments = await EntityPlanRestaurant.findAll({
      where: { entity_plan_id: planId },
      include: [{
        model: Restaurant,
        as: 'restaurant',
        attributes: ['id', 'name', 'status', 'address', 'phone']
      }],
      order: [['createdAt', 'DESC']]
    });

    res.json({ success: true, data: assignments });
  } catch (error) {
    console.error('Error fetching plan restaurants:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch plan restaurants' });
  }
});

// Helper: compute next billing date for a plan (defaults to 1st of next month if no billing_day set)
function computeNextBillingDate(billingDay) {
  const today = new Date();
  const day = Math.max(1, Math.min(31, parseInt(billingDay || 1)));
  // Next month, clamped to month length
  let year = today.getFullYear();
  let month = today.getMonth() + 1; // 0-indexed → 1-indexed next month
  if (month > 11) { year++; month = 0; }
  const lastDayOfMonth = new Date(year, month + 1, 0).getDate();
  const targetDay = Math.min(day, lastDayOfMonth);
  const next = new Date(year, month, targetDay);
  const yyyy = next.getFullYear();
  const mm = String(next.getMonth() + 1).padStart(2, '0');
  const dd = String(next.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// POST /api/brands/:id/plans/:planId/restaurants - Assign restaurants to a plan
// Behavior:
//   - If restaurant has no active plan under this brand → immediate assignment
//   - If restaurant already has a DIFFERENT active plan under this brand → schedule as pending for next billing cycle
//   - If restaurant already has the SAME active plan → no-op
router.post('/:id/plans/:planId/restaurants', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const plan = await EntityPlan.findOne({
      where: { id: planId, entity_type: 'brand', entity_id: id },
      include: [{ model: EntityPlanPrice, as: 'prices' }]
    });
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    const { restaurant_ids } = req.body;
    if (!restaurant_ids || !Array.isArray(restaurant_ids) || restaurant_ids.length === 0) {
      return res.status(400).json({ success: false, message: 'restaurant_ids array is required' });
    }

    // R1 (restaurant.brand_id == plan.entity_id) used to block assignment here.
    // Removed: restaurant is source of truth and may belong to a different brand at
    // any moment (brand/concept flex). Plan assignment is a billing record only.
    // See docs/ADDRESS_STANDARDIZATION.md §2 (retrospective).
    const restaurants = await Restaurant.findAll({
      where: { id: restaurant_ids },
      attributes: ['id', 'name', 'currency', 'brand_id']
    });

    if (restaurants.length !== restaurant_ids.length) {
      return res.status(400).json({ success: false, message: 'One or more restaurants not found' });
    }

    const results = [];
    const currency_warnings = [];

    for (const restaurant of restaurants) {
      try {
        const restCurrency = restaurant.currency || 'MYR';
        if (plan.charge_type === 'fixed') {
          const priceRecord = (plan.prices || []).find(p => p.currency === restCurrency);
          if (!priceRecord || parseFloat(priceRecord.monthly_price || 0) <= 0) {
            currency_warnings.push({
              restaurant_id: restaurant.id,
              restaurant_name: restaurant.name,
              currency: restCurrency,
              message: `Plan "${plan.name}" has no pricing for ${restCurrency}. Please add pricing for this currency before generating invoices.`
            });
          }
        }

        // Find any active EPR for this restaurant under this brand's plans
        const existingActive = await EntityPlanRestaurant.findOne({
          where: { restaurant_id: restaurant.id, is_active: true },
          include: [{
            model: EntityPlan,
            as: 'plan',
            where: { entity_type: 'brand', entity_id: id },
            required: true
          }]
        });

        if (existingActive && existingActive.entity_plan_id === parseInt(planId)) {
          // Same plan already active — no-op (clear any pending change)
          await existingActive.update({ pending_plan_id: null, pending_activation_date: null });
          results.push({ restaurant_id: restaurant.id, status: 'already_assigned' });
        } else if (existingActive) {
          // Different plan active — schedule as pending for next billing cycle
          const effectiveDate = computeNextBillingDate(plan.billing_day);
          await existingActive.update({
            pending_plan_id: parseInt(planId),
            pending_activation_date: effectiveDate
          });
          results.push({
            restaurant_id: restaurant.id,
            status: 'scheduled',
            pending_plan_id: parseInt(planId),
            pending_activation_date: effectiveDate
          });
        } else {
          // No active plan — assign immediately
          const [assignment, created] = await EntityPlanRestaurant.findOrCreate({
            where: { entity_plan_id: planId, restaurant_id: restaurant.id },
            defaults: { activation_date: new Date(), is_active: true }
          });
          if (!created && !assignment.is_active) {
            await assignment.update({ is_active: true, activation_date: new Date(), pending_plan_id: null, pending_activation_date: null });
          }
          results.push({ restaurant_id: restaurant.id, status: created ? 'assigned' : 'reactivated' });
        }
      } catch (e) {
        results.push({ restaurant_id: restaurant.id, status: 'error', message: e.message });
      }
    }

    const response = { success: true, data: results };
    if (currency_warnings.length > 0) response.currency_warnings = currency_warnings;
    res.json(response);
  } catch (error) {
    console.error('Error assigning restaurants to plan:', error);
    res.status(500).json({ success: false, message: 'Failed to assign restaurants' });
  }
});

// DELETE /api/brands/:id/plans/:planId/restaurants/:restaurantId - Unassign a restaurant
router.delete('/:id/plans/:planId/restaurants/:restaurantId', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId, restaurantId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const assignment = await EntityPlanRestaurant.findOne({
      where: { entity_plan_id: planId, restaurant_id: restaurantId }
    });

    if (!assignment) {
      return res.status(404).json({ success: false, message: 'Assignment not found' });
    }

    await assignment.update({ is_active: false, pending_plan_id: null, pending_activation_date: null });

    res.json({ success: true, message: 'Restaurant unassigned from plan' });
  } catch (error) {
    console.error('Error unassigning restaurant:', error);
    res.status(500).json({ success: false, message: 'Failed to unassign restaurant' });
  }
});

// POST /api/brands/:id/plans/:planId/restaurants/:restaurantId/cancel-pending - Cancel scheduled plan change
router.post('/:id/plans/:planId/restaurants/:restaurantId/cancel-pending', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId, restaurantId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const assignment = await EntityPlanRestaurant.findOne({
      where: { entity_plan_id: planId, restaurant_id: restaurantId, is_active: true }
    });
    if (!assignment) return res.status(404).json({ success: false, message: 'Active assignment not found' });

    if (!assignment.pending_plan_id) {
      return res.status(400).json({ success: false, message: 'No pending change to cancel' });
    }

    await assignment.update({ pending_plan_id: null, pending_activation_date: null });
    res.json({ success: true, message: 'Pending plan change cancelled' });
  } catch (error) {
    console.error('Error cancelling pending change:', error);
    res.status(500).json({ success: false, message: 'Failed to cancel pending change' });
  }
});

// PUT /api/brands/:id/plans/:planId/restaurants/:restaurantId/discount - Set discount for a restaurant
router.put('/:id/plans/:planId/restaurants/:restaurantId/discount', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId, restaurantId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const { discount_type, discount_value, discount_reason } = req.body;

    if (!['none', 'percentage', 'fixed'].includes(discount_type)) {
      return res.status(400).json({ success: false, message: 'Invalid discount_type. Must be none, percentage, or fixed.' });
    }

    const numValue = parseFloat(discount_value) || 0;
    if (discount_type === 'percentage' && (numValue < 0 || numValue > 100)) {
      return res.status(400).json({ success: false, message: 'Percentage discount must be between 0 and 100.' });
    }
    if (numValue < 0) {
      return res.status(400).json({ success: false, message: 'Discount value cannot be negative.' });
    }

    const assignment = await EntityPlanRestaurant.findOne({
      where: { entity_plan_id: planId, restaurant_id: restaurantId, is_active: true }
    });

    if (!assignment) {
      return res.status(404).json({ success: false, message: 'Active plan assignment not found' });
    }

    await assignment.update({
      discount_type: discount_type || 'none',
      discount_value: numValue,
      discount_reason: discount_reason || null
    });

    res.json({ success: true, data: assignment });
  } catch (error) {
    console.error('Error setting discount:', error);
    res.status(500).json({ success: false, message: 'Failed to set discount' });
  }
});

// GET /api/brands/:id/plans/:planId/prices - Get multi-currency prices for a plan
router.get('/:id/plans/:planId/prices', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const prices = await EntityPlanPrice.findAll({
      where: { entity_plan_id: planId },
      order: [['currency', 'ASC']]
    });

    res.json({ success: true, data: prices });
  } catch (error) {
    console.error('Error fetching plan prices:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch plan prices' });
  }
});

// PUT /api/brands/:id/plans/:planId/prices - Update multi-currency prices for a plan
router.put('/:id/plans/:planId/prices', authenticateToken, requireBrandModule('brand_plans'), async (req, res) => {
  try {
    const { id, planId } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const plan = await EntityPlan.findOne({
      where: { id: planId, entity_type: 'brand', entity_id: id }
    });
    if (!plan) return res.status(404).json({ success: false, message: 'Plan not found' });

    const { prices } = req.body;
    if (!prices || typeof prices !== 'object') {
      return res.status(400).json({ success: false, message: 'prices object is required' });
    }

    const results = [];
    for (const [currCode, priceData] of Object.entries(prices)) {
      const monthlyPrice = parseFloat(priceData.monthly_price) || 0;
      const annualPrice = parseFloat(priceData.annual_price) || 0;

      const [priceRecord, created] = await EntityPlanPrice.findOrCreate({
        where: { entity_plan_id: planId, currency: currCode },
        defaults: { monthly_price: monthlyPrice, annual_price: annualPrice, is_active: true }
      });

      if (!created) {
        await priceRecord.update({ monthly_price: monthlyPrice, annual_price: annualPrice });
      }

      results.push({ currency: currCode, monthly_price: monthlyPrice, annual_price: annualPrice, created });
    }

    res.json({ success: true, data: results });
  } catch (error) {
    console.error('Error updating plan prices:', error);
    res.status(500).json({ success: false, message: 'Failed to update plan prices' });
  }
});

// ============================================
// Revenue & Invoice Calculation APIs
// ============================================

/**
 * Calculate charges for a single plan (1 plan = 1 charge item)
 * @param {object} plan - EntityPlan instance (with prices if fixed type)
 * @param {number} revenue - Total revenue for the billing period
 * @param {number} taxRate - Tax rate percentage (e.g., 6 for 6%) from payment settings
 * @param {string} currency - Currency code for fixed pricing lookup
 * @returns {object} { items: [], subtotal, taxAmount, totalAmount }
 */
/**
 * 플랜의 고정 월요금 — 인보이스 통화 우선, 없으면 첫 가격행 (2026-09-17).
 * 발행·미리보기·구독목록이 **같은 값**을 보게 하려고 한 곳에 둔다.
 */
function planFixedPrice(plan, currency) {
  if (!plan) return 0;
  const ct = plan.charge_type || 'fixed';
  if (ct !== 'fixed' && ct !== 'combined' && ct !== 'additive') return 0;
  const rows = plan.prices || [];
  const row = (currency ? rows.find(p => p.currency === currency) : null) || rows[0];
  return parseFloat(row?.monthly_price || 0);
}


// GET /api/brands/:id/revenue - Get revenue summary for brand restaurants
router.get('/:id/revenue', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const { start_date, end_date, restaurant_id } = req.query;

    if (!start_date || !end_date) {
      return res.status(400).json({ success: false, message: 'start_date and end_date are required' });
    }

    // Build restaurant filter
    const restaurantWhere = { brand_id: id };
    if (restaurant_id) {
      restaurantWhere.id = restaurant_id;
    }

    const restaurants = await Restaurant.findAll({
      where: restaurantWhere,
      attributes: ['id', 'name']
    });

    const restaurantIds = restaurants.map(r => r.id);
    if (restaurantIds.length === 0) {
      return res.json({ success: true, data: { total_revenue: 0, restaurants: [] } });
    }

    // Query completed orders revenue per restaurant
    const revenueData = await Order.findAll({
      attributes: [
        'restaurant_id',
        [sequelize.literal(`SUM(${require('../utils/staffMealAllowance').REVENUE_SQL})`), 'revenue'] /* 스탭밀 회사 부담 몫 뺌 — 비율 요금 매출 기준 (2026-12-15 Irene «권고대로») */,
        [sequelize.literal(`SUM(CASE WHEN ${require('../utils/staffMealAllowance').FULL_STAFF_MEAL_SQL} THEN 0 ELSE 1 END)`), 'order_count']
      ],
      where: {
        restaurant_id: { [Op.in]: restaurantIds },
        status: 'completed',
        order_date: {
          [Op.between]: [new Date(start_date), new Date(end_date + 'T23:59:59')]
        },
        is_deleted: false
      },
      group: ['restaurant_id'],
      raw: true
    });

    // Map revenue to restaurants
    const revenueMap = {};
    revenueData.forEach(r => {
      revenueMap[r.restaurant_id] = {
        revenue: parseFloat(r.revenue || 0),
        order_count: parseInt(r.order_count || 0)
      };
    });

    const result = restaurants.map(r => ({
      restaurant_id: r.id,
      restaurant_name: r.name,
      revenue: revenueMap[r.id]?.revenue || 0,
      order_count: revenueMap[r.id]?.order_count || 0
    }));

    const totalRevenue = result.reduce((sum, r) => sum + r.revenue, 0);

    res.json({
      success: true,
      data: {
        period: { start_date, end_date },
        total_revenue: totalRevenue,
        restaurants: result
      }
    });
  } catch (error) {
    console.error('Error fetching revenue:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch revenue data' });
  }
});

// GET /api/brands/:id/invoice-preview - Preview invoice charges for a restaurant+plan
router.get('/:id/invoice-preview', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const { plan_id, restaurant_id, start_date, end_date } = req.query;

    if (!plan_id || !restaurant_id) {
      return res.status(400).json({ success: false, message: 'plan_id and restaurant_id are required' });
    }

    const plan = await EntityPlan.findOne({
      where: { id: plan_id, entity_type: 'brand', entity_id: id },
      include: [{ model: EntityPlanPrice, as: 'prices' }]
    });
    if (!plan) {
      return res.status(404).json({ success: false, message: 'Plan not found' });
    }

    // Calculate period if not provided (default: last month)
    const now = new Date();
    const periodEnd = end_date ? new Date(end_date + 'T23:59:59') : new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);
    const periodStart = start_date ? new Date(start_date) : new Date(periodEnd.getFullYear(), periodEnd.getMonth(), 1);

    // Get revenue for this restaurant in the period
    const revenueResult = await Order.findOne({
      attributes: [
        [sequelize.literal(`SUM(${require('../utils/staffMealAllowance').REVENUE_SQL})`), 'revenue'] /* 스탭밀 회사 부담 몫 뺌 — 비율 요금 매출 기준 (2026-12-15 Irene «권고대로») */
      ],
      where: {
        restaurant_id,
        status: 'completed',
        order_date: { [Op.between]: [periodStart, periodEnd] },
        is_deleted: false
      },
      raw: true
    });

    const revenue = parseFloat(revenueResult?.revenue || 0);
    // 미리보기도 **발행과 같은 계산식**이어야 한다 (2026-09-17 Fable 게이트 보완 1).
    //   전에는 미리보기가 정가, 실제 발행은 할인가로 나와 숫자가 달랐다.
    const previewPr = await EntityPlanRestaurant.findOne({
      where: { entity_plan_id: plan.id, restaurant_id }
    });
    const charges = invoiceScheduler.calculatePlanCharges(
      plan, revenue,
      {
        type: previewPr?.discount_type || 'none',
        value: parseFloat(previewPr?.discount_value) || 0,
        reason: previewPr?.discount_reason || null
      },
      planFixedPrice(plan, null),
      1
    );

    res.json({
      success: true,
      data: {
        plan_id: plan.id,
        plan_name: plan.name,
        restaurant_id: parseInt(restaurant_id),
        period: {
          start: periodStart.toISOString().split('T')[0],
          end: periodEnd.toISOString().split('T')[0]
        },
        revenue,
        ...charges
      }
    });
  } catch (error) {
    console.error('Error generating invoice preview:', error);
    res.status(500).json({ success: false, message: 'Failed to generate preview' });
  }
});

// POST /api/brands/:id/generate-invoices - Manually trigger invoice generation for brand plans
router.post('/:id/generate-invoices', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    const { plan_id, billing_period_start, billing_period_end } = req.body;

    // Get active plans for this brand
    const planWhere = { entity_type: 'brand', entity_id: id, is_active: true, auto_generate: true };
    if (plan_id) planWhere.id = plan_id;

    const plans = await EntityPlan.findAll({
      where: planWhere,
      include: [{
        model: EntityPlanRestaurant,
        as: 'planRestaurants',
        where: { is_active: true },
        include: [{ model: Restaurant, as: 'restaurant', attributes: ['id', 'name', 'email', 'currency'] }]
      }, {
        model: EntityPlanPrice,
        as: 'prices'
      }]
    });

    if (plans.length === 0) {
      return res.json({ success: true, message: 'No active plans with assigned restaurants', generated: 0 });
    }

    // Calculate billing period (default: previous month)
    const now = new Date();
    const periodEnd = billing_period_end
      ? new Date(billing_period_end + 'T23:59:59')
      : new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);
    const periodStart = billing_period_start
      ? new Date(billing_period_start)
      : new Date(periodEnd.getFullYear(), periodEnd.getMonth(), 1);
    const dueDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 14); // 14 days from now

    let generated = 0;
    let skipped = 0;
    const results = [];

    // Validate payment methods exist for each plan's currency
    const { hasPaymentMethodForCurrency } = require('../utils/paymentSettingsHelper');
    const brandPaymentSettings = access.brand.payment_settings || {};

    for (const plan of plans) {
      for (const pr of plan.planRestaurants) {
        const restaurant = pr.restaurant;
        if (!restaurant) continue;

        // Use restaurant's base currency (design rule: invoice in recipient's currency)
        const invoiceCurrency = restaurant.currency || 'MYR';

        // Validate issuer has payment methods for this restaurant's currency
        if (!hasPaymentMethodForCurrency(brandPaymentSettings, invoiceCurrency)) {
          skipped++;
          results.push({
            restaurant: restaurant.name,
            status: 'skipped',
            reason: `No payment methods configured for ${invoiceCurrency}. Please set up payment settings first.`
          });
          continue;
        }

        // For fixed plans, verify pricing exists for restaurant's currency
        if (plan.charge_type === 'fixed') {
          const priceRecord = (plan.prices || []).find(p => p.currency === invoiceCurrency);
          if (!priceRecord || parseFloat(priceRecord.monthly_price || 0) <= 0) {
            skipped++;
            results.push({
              restaurant: restaurant.name,
              status: 'skipped',
              reason: `No pricing set for ${invoiceCurrency} in plan "${plan.name}". Please add pricing for this currency.`
            });
            continue;
          }
        }

        // Check for duplicate
        const existing = await Invoice.findOne({
          where: {
            restaurant_id: restaurant.id,
            issuer_type: 'brand',
            issuer_id: parseInt(id),
            billing_period_start: periodStart,
            type: 'automatic'
          }
        });

        if (existing) {
          skipped++;
          results.push({ restaurant: restaurant.name, status: 'skipped', reason: 'Invoice already exists' });
          continue;
        }

        // Get revenue
        const revenueResult = await Order.findOne({
          attributes: [[sequelize.literal(`SUM(${require('../utils/staffMealAllowance').REVENUE_SQL})`), 'revenue'] /* 스탭밀 회사 부담 몫 뺌 — 비율 요금 매출 기준 (2026-12-15 Irene «권고대로») */],
          where: {
            restaurant_id: restaurant.id,
            status: 'completed',
            order_date: { [Op.between]: [periodStart, periodEnd] },
            is_deleted: false
          },
          raw: true
        });
        const revenue = parseFloat(revenueResult?.revenue || 0);

        // 계산식은 **스케줄러 것 하나**를 쓴다 (2026-09-17 Fable 판정 ②).
        //   전에는 이 라우트가 자기 계산식을 갖고 있어 **매장별 할인을 한 번도 싣지 않았다** —
        //   구독 화면에서 할인을 정해 둬도 수동 발행 인보이스는 정가로 나갔다.
        const discountInfo = {
          type: pr.discount_type || 'none',
          value: parseFloat(pr.discount_value) || 0,
          reason: pr.discount_reason || null
        };
        const charges = invoiceScheduler.calculatePlanCharges(
          plan, revenue, discountInfo, planFixedPrice(plan, invoiceCurrency), 1);

        // ⛔ 「총액 0 이면 건너뛴다」 였다 — **100% 할인해 준 것이 통째로 사라졌다.**
        //   Irene: 「인보이스가 0원 무료라도 발행해서 할인해준 건 보여줘야 해」
        //   이제 **정가가 0 일 때만** 건너뛴다(보여줄 할인이 없는 경우).
        if (charges.subtotal <= 0) {
          skipped++;
          results.push({ restaurant: restaurant.name, status: 'skipped', reason: 'No chargeable amount (price not set or no revenue)' });
          continue;
        }

        // Generate invoice number
        const invoiceNumber = await generateBrandInvoiceNumber(id);

        // Create invoice
        const invoice = await Invoice.create({
          restaurant_id: restaurant.id,
          invoice_number: invoiceNumber,
          type: 'automatic',
          invoice_category: 'brand_plan',
          category_display_name: plan.name,
          billing_period_start: periodStart,
          billing_period_end: periodEnd,
          due_date: dueDate,
          subtotal: charges.subtotal,
          discount_type: charges.discountType,
          discount_value: charges.discountValue,
          discount_amount: charges.discountAmount,
          discount_reason: charges.discountReason,
          total_amount: charges.totalAmount,
          currency: invoiceCurrency,
          // 할인 후 받을 것이 없으면 «미납» 으로 두지 않는다 — 0원은 결제할 수도 없어
          //   영원히 미수로 남는다. 「받을 것 없음」으로 닫고 할인 내역만 보여준다.
          status: charges.totalAmount <= 0 ? 'paid' : 'pending_payment',
          paid_amount: charges.totalAmount <= 0 ? 0 : null,
          paid_at: charges.totalAmount <= 0 ? now : null,
          notes: `Auto-generated invoice for ${plan.name}. Billing period: ${periodStart.toISOString().split('T')[0]} ~ ${periodEnd.toISOString().split('T')[0]}`,
          issued_by: req.user.id,
          issued_at: now,
          issuer_type: 'brand',
          issuer_id: parseInt(id),
          payer_type: 'restaurant',
          // ⛔ 전에는 null 이었다 — 그래서 발행된 인보이스가 «청구 대상 없음» 으로 남았다
          //   (운영 47·48·59 가 그 결과다). 받는 쪽은 이 매장이다.
          payer_id: restaurant.id
        });

        // Create invoice items
        const invoiceItems = charges.items.map(item => ({
          ...item,
          invoice_id: invoice.id
        }));
        await InvoiceItem.bulkCreate(invoiceItems);

        // Single source of truth: items + additional_charges + discount drive header.
        const { finalizeInvoice } = require('../utils/invoiceCalculation');
        await finalizeInvoice(invoice.id);

        generated++;
        results.push({
          restaurant: restaurant.name,
          status: 'generated',
          invoice_number: invoiceNumber,
          amount: charges.totalAmount,
          revenue
        });
      }
    }

    res.json({
      success: true,
      data: {
        generated,
        skipped,
        total: generated + skipped,
        period: { start: periodStart.toISOString().split('T')[0], end: periodEnd.toISOString().split('T')[0] },
        results
      }
    });
  } catch (error) {
    console.error('Error generating brand invoices:', error);
    res.status(500).json({ success: false, message: 'Failed to generate invoices' });
  }
});

// GET /api/brands/:id/subscriptions - Get subscription status for brand restaurants
router.get('/:id/subscriptions', authenticateToken, requireBrandModule('brand_subscriptions'), async (req, res) => {
  try {
    const { id } = req.params;
    const access = await verifyBrandAccess(req, id);
    if (access.error) return res.status(access.status).json({ success: false, message: access.error });

    // Get all restaurants with their plan assignments
    const restaurants = await Restaurant.findAll({
      where: { brand_id: id },
      attributes: ['id', 'name', 'email', 'status', 'phone', 'address', 'currency'],
      include: [{
        model: EntityPlanRestaurant,
        as: 'entityPlanRestaurants',
        required: false,
        include: [{
          model: EntityPlan,
          as: 'plan',
          where: { entity_type: 'brand', entity_id: id },
          required: false,
          include: [{ model: EntityPlanPrice, as: 'prices' }]
        }]
      }]
    });

    // Get latest invoices per restaurant (brand-issued)
    const restaurantIds = restaurants.map(r => r.id);
    let latestInvoices = [];
    if (restaurantIds.length > 0) {
      latestInvoices = await Invoice.findAll({
        where: {
          restaurant_id: { [Op.in]: restaurantIds },
          issuer_type: 'brand',
          issuer_id: parseInt(id)
        },
        order: [['createdAt', 'DESC']],
        attributes: ['id', 'restaurant_id', 'invoice_number', 'total_amount', 'status', 'billing_period_start', 'billing_period_end', 'due_date', 'createdAt']
      });
    }

    // Get current month revenue per restaurant
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

    let revenueData = [];
    if (restaurantIds.length > 0) {
      revenueData = await Order.findAll({
        attributes: [
          'restaurant_id',
          [sequelize.literal(`SUM(${require('../utils/staffMealAllowance').REVENUE_SQL})`), 'revenue'] /* 스탭밀 회사 부담 몫 뺌 — 비율 요금 매출 기준 (2026-12-15 Irene «권고대로») */,
          [sequelize.literal(`SUM(CASE WHEN ${require('../utils/staffMealAllowance').FULL_STAFF_MEAL_SQL} THEN 0 ELSE 1 END)`), 'order_count']
        ],
        where: {
          restaurant_id: { [Op.in]: restaurantIds },
          // 매출 정의는 utils/revenueOrders 하나뿐이다 (2026-09-17).
          //   전에는 'completed' 만 세어 **서빙 완료된 주문이 빠졌고**, 같은 브랜드를
          //   퍼포먼스 화면에서 보면 다른 숫자가 나왔다.
          ...revenueOrderWhere(),
          order_date: { [Op.between]: [monthStart, monthEnd] }
        },
        group: ['restaurant_id'],
        raw: true
      });
    }

    const revenueMap = {};
    revenueData.forEach(r => {
      revenueMap[r.restaurant_id] = { revenue: parseFloat(r.revenue || 0), order_count: parseInt(r.order_count || 0) };
    });

    // Build invoice map (latest per restaurant)
    const invoiceMap = {};
    latestInvoices.forEach(inv => {
      if (!invoiceMap[inv.restaurant_id]) {
        invoiceMap[inv.restaurant_id] = inv;
      }
    });

    // Collect pending_plan_ids so we can resolve plan names in one query
    const pendingPlanIds = new Set();
    restaurants.forEach(r => {
      (r.entityPlanRestaurants || []).forEach(epr => {
        if (epr.is_active && epr.pending_plan_id) pendingPlanIds.add(epr.pending_plan_id);
      });
    });
    const pendingPlansById = {};
    if (pendingPlanIds.size > 0) {
      const plans = await EntityPlan.findAll({
        where: { id: [...pendingPlanIds], entity_type: 'brand', entity_id: id }
      });
      plans.forEach(p => { pendingPlansById[p.id] = p; });
    }

    // Build response
    const data = restaurants.map(r => {
      const activePlan = r.entityPlanRestaurants?.find(epr => epr.is_active && epr.plan);
      const latestInvoice = invoiceMap[r.id];
      const monthRevenue = revenueMap[r.id]?.revenue || 0;
      const monthOrders = revenueMap[r.id]?.order_count || 0;

      // Calculate estimated charges if plan exists
      let estimatedCharges = null;
      if (activePlan?.plan) {
        // «예상 청구액» 도 발행과 같은 계산식 — 할인이 반영된 값이 보여야 한다.
        estimatedCharges = invoiceScheduler.calculatePlanCharges(
          activePlan.plan, monthRevenue,
          {
            type: activePlan.discount_type || 'none',
            value: parseFloat(activePlan.discount_value) || 0,
            reason: activePlan.discount_reason || null
          },
          planFixedPrice(activePlan.plan, r.currency),
          1
        );
      }

      // Pending plan (scheduled change)
      let pending_plan = null;
      if (activePlan && activePlan.pending_plan_id && pendingPlansById[activePlan.pending_plan_id]) {
        const pp = pendingPlansById[activePlan.pending_plan_id];
        pending_plan = {
          id: pp.id,
          name: pp.name,
          charge_type: pp.charge_type,
          percentage_value: pp.percentage_value,
          billing_day: pp.billing_day,
          activation_date: activePlan.pending_activation_date
        };
      }

      return {
        restaurant_id: r.id,
        restaurant_name: r.name,
        restaurant_email: r.email,
        restaurant_status: r.status,
        restaurant_currency: r.currency || 'MYR',
        plan: activePlan ? {
          id: activePlan.plan.id,
          name: activePlan.plan.name,
          charge_type: activePlan.plan.charge_type,
          percentage_value: activePlan.plan.percentage_value,
          revenue_base: activePlan.plan.revenue_base,
          billing_day: activePlan.plan.billing_day,
          auto_generate: activePlan.plan.auto_generate,
          activation_date: activePlan.activation_date,
          discount_type: activePlan.discount_type || 'none',
          discount_value: parseFloat(activePlan.discount_value) || 0,
          discount_reason: activePlan.discount_reason || null
        } : null,
        pending_plan,
        latest_invoice: latestInvoice ? {
          id: latestInvoice.id,
          invoice_number: latestInvoice.invoice_number,
          total_amount: latestInvoice.total_amount,
          status: latestInvoice.status,
          billing_period_start: latestInvoice.billing_period_start,
          billing_period_end: latestInvoice.billing_period_end,
          due_date: latestInvoice.due_date
        } : null,
        current_month: {
          revenue: monthRevenue,
          order_count: monthOrders,
          estimated_charges: estimatedCharges
        }
      };
    });

    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching brand subscriptions:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch subscriptions' });
  }
});

// Brand Sales Trend API - 대시보드 차트용
router.get('/:id/sales-trend', authenticateToken, requireRole('Brand General', 'Brand Manager', 'System Admin'), async (req, res) => {
  try {
    const brandId = req.params.id;
    const { period = 'month' } = req.query;

    // 브랜드 접근 권한 확인
    const brand = await Brand.findByPk(brandId);
    if (!brand) return res.status(404).json({ success: false, message: 'Brand not found' });
    if (req.user.role === 'Brand General' && brand.owner_id !== req.user.id && req.user.brand_id !== brand.id) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    // 브랜드 소속 레스토랑 ID 조회
    const restaurants = await Restaurant.findAll({
      where: { brand_id: brandId },
      attributes: ['id']
    });
    const restaurantIds = restaurants.map(r => r.id);

    if (restaurantIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    // 기간 계산
    const now = new Date();
    let startDate = new Date();
    let groupBy = '';
    let dateFormat = '';

    switch (period) {
      case 'week':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        groupBy = 'DATE(order_date)';
        dateFormat = 'DATE_FORMAT(order_date, "%m/%d")';
        break;
      case 'year':
        startDate = new Date(now.getFullYear(), 0, 1);
        groupBy = 'MONTH(order_date)';
        dateFormat = 'DATE_FORMAT(order_date, "%Y-%m")';
        break;
      case 'month':
      default:
        startDate = new Date(now.getFullYear(), now.getMonth(), 1);
        groupBy = 'DATE(order_date)';
        dateFormat = 'DATE_FORMAT(order_date, "%m/%d")';
        break;
    }

    const sequelize = require('sequelize');
    const trendData = await Order.findAll({
      where: {
        restaurant_id: restaurantIds,
        order_date: { [Op.between]: [startDate, now] },
        ...revenueOrderWhere() // 매출 = 완료·서빙 주문 (2026-12-30 — 전엔 진행 중·삭제 주문도 셌다)
      },
      attributes: [
        [sequelize.literal(`SUM(${require('../utils/staffMealAllowance').REVENUE_SQL})`), 'sales'], // 스탭밀 몫 뺌 (2026-12-15)
        [sequelize.literal(`SUM(CASE WHEN ${require('../utils/staffMealAllowance').FULL_STAFF_MEAL_SQL} THEN 0 ELSE 1 END)`), 'orders'], // 전부 스탭밀 주문은 건수에서 빠짐
        [sequelize.literal(dateFormat), 'date']
      ],
      group: [sequelize.literal(dateFormat)],
      order: [sequelize.literal(dateFormat)]
    });

    res.json({
      success: true,
      data: trendData.map(item => ({
        date: item.dataValues.date,
        sales: parseFloat(item.dataValues.sales || 0),
        orders: parseInt(item.dataValues.orders || 0)
      }))
    });
  } catch (error) {
    console.error('Error fetching brand sales trend:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch sales trend' });
  }
});

/**
 * Generate invoice number for brand: INV-BR{brandId}YYMMDDNNN
 */
async function generateBrandInvoiceNumber(brandId) {
  const now = new Date();
  const year = String(now.getFullYear()).slice(-2);
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const prefix = `INV-BR${brandId}${year}${month}${day}`;

  const lastInvoice = await Invoice.findOne({
    where: { invoice_number: { [Op.like]: `${prefix}%` } },
    order: [['invoice_number', 'DESC']],
    attributes: ['invoice_number']
  });

  let nextNumber = 1;
  if (lastInvoice?.invoice_number) {
    const match = lastInvoice.invoice_number.match(/(\d{3})$/);
    if (match) nextNumber = parseInt(match[1], 10) + 1;
  }

  return `${prefix}${String(nextNumber).padStart(3, '0')}`;
}

// ============================================
// Brand Manager (Staff) APIs
// ============================================

// Get all managers for a brand

module.exports = router;
