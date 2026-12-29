const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const database = require('../config/database');
const {
  Product,
  Recipe,
  RecipeIngredient,
  Ingredient,
  Restaurant,
  RestaurantIngredientCost
} = require('../models');
const { authenticateToken } = require('../middleware/auth');
const { convertQuantity } = require('../utils/recipeCost');
const { perSaleFactor } = require('../utils/recipeYield');

// All routes require authentication
router.use(authenticateToken);

// 레스토랑의 코스트 오버라이드 맵 조회 헬퍼
async function getRestaurantCostMap(restaurantId) {
  // 브랜드 공유 재료의 오버레이만 (2026-09-11 §8-4 D-5) — 매장 소유 재료는 재료 행 unit_cost 가 매장 층이라
  //   옛 오버레이를 읽지 않는다. 단일 소스는 services/storeCost.js.
  const overlay = await require('../services/storeCost').loadOverlayMap(restaurantId);
  const map = {};
  overlay.forEach((v, k) => { map[k] = v; });
  return map;
}

// ingredient의 effective unit_cost 반환 (restaurant override > brand cost)
//   값의 뜻 = **기준양(base_quantity)의 가격** — 재료 행·매장 오버레이 모두(2026-10-04 Fable 판정 E, TRADE_STRUCTURE §2-2).
function getEffectiveCost(ingredient, costMap) {
  if (!ingredient) return 0;
  const override = costMap[ingredient.id];
  return override !== undefined ? override : parseFloat(ingredient.unit_cost);
}

// 레시피 수량(취급단위) 1 당 원가 — 기준양 가격 ÷ 기준양. 수량을 곱하는 곳은 전부 이것을 쓴다.
//   예전엔 기준양 가격에 g 수량을 그대로 곱해 기준양 1000 인 재료가 1000배로 나왔다(Fable 2026-09-29 §1-4 읽는 쪽 ②).
function costPerUnit(ingredient, costMap) {
  if (!ingredient) return 0;
  const bq = parseFloat(ingredient.base_quantity) || 1;
  return (getEffectiveCost(ingredient, costMap) || 0) / bq;
}

// 레시피 한 줄의 원가 = 취급단위 1 당 원가 × (레시피 단위 → 재료 단위 환산 수량).
//   환산이 안 되는 단위 조합이면 null(«모름») — 원래 수량을 그대로 곱해 틀린 값을 내지 않는다.
//   단위 환산 규칙은 utils/recipeCost.convertQuantity 한 곳(저장 경로와 같은 식).
function lineCost(ri, costMap) {
  const ing = ri && ri.ingredient;
  if (!ing) return null;
  const qty = convertQuantity(ri.quantity, ri.unit || ing.unit, ing.unit);
  if (qty === null) return null;
  return costPerUnit(ing, costMap) * qty;
}

// Get product with recipe details
router.get('/restaurants/:restaurantId/products/:productId/recipe', async (req, res) => {
  try {
    const { restaurantId, productId } = req.params;

    const product = await Product.findOne({
      where: {
        id: productId,
        restaurant_id: restaurantId
      },
      include: [{
        model: Recipe,
        as: 'recipe',
        include: [{
          model: RecipeIngredient,
          as: 'recipeIngredients',
          include: [{
            model: Ingredient,
            as: 'ingredient',
            attributes: ['id', 'name', 'unit', 'unit_cost', 'base_quantity', 'category', 'current_stock']
          }]
        }]
      }]
    });

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    // 레스토랑 코스트 오버라이드 맵 조회
    const costMap = await getRestaurantCostMap(restaurantId);

    // Calculate total ingredient cost if recipe exists (with effective cost)
    let totalCost = 0;
    if (product.recipe && product.recipe.recipeIngredients) {
      product.recipe.recipeIngredients.forEach(ri => {
        if (ri.ingredient) {
          const ingredientCost = (lineCost(ri, costMap) || 0);
          totalCost += ingredientCost;
        }
      });
    }

    res.json({
      success: true,
      data: {
        product: {
          id: product.id,
          name: product.name,
          price: product.price,
          category: product.category,
          recipe_id: product.recipe_id
        },
        recipe: product.recipe ? {
          id: product.recipe.id,
          name: product.recipe.name,
          description: product.recipe.description,
          prep_time: product.recipe.prep_time,
          cook_time: product.recipe.cook_time,
          instructions_summary: product.recipe.instructions_summary,
          instructions_detail: product.recipe.instructions_detail,
          total_ingredient_cost: totalCost,
          ingredients: product.recipe.recipeIngredients?.map(ri => {
            const effectiveUnitCost = getEffectiveCost(ri.ingredient, costMap);
            return {
              id: ri.id,
              ingredient_id: ri.ingredient_id,
              ingredient_name: ri.ingredient?.name,
              quantity: parseFloat(ri.quantity),
              unit: ri.unit,
              unit_cost: effectiveUnitCost,
              brand_cost: parseFloat(ri.ingredient?.unit_cost || 0),
              total_cost: lineCost(ri, costMap),
              current_stock: parseFloat(ri.ingredient?.current_stock || 0),
              notes: ri.notes
            };
          }) || []
        } : null
      }
    });
  } catch (error) {
    console.error('Error fetching product recipe:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch product recipe' });
  }
});

// Get all products with recipe status
router.get('/restaurants/:restaurantId/products/recipe-status', async (req, res) => {
  try {
    const { restaurantId } = req.params;

    const products = await Product.findAll({
      where: { restaurant_id: restaurantId },
      include: [{
        model: Recipe,
        as: 'recipe',
        attributes: ['id', 'name', 'total_ingredient_cost', 'owner_type', 'yield_amount', 'yield_unit'],
        required: false,
        include: [{
          model: RecipeIngredient,
          as: 'recipeIngredients',
          include: [{ model: Ingredient, as: 'ingredient', attributes: ['id', 'unit', 'unit_cost', 'base_quantity'] }]
        }]
      }],
      order: [['category', 'ASC'], ['name', 'ASC']]
    });

    // 레스토랑 코스트 오버라이드 맵 조회
    const costMap = await getRestaurantCostMap(restaurantId);

    const data = products.map(p => {
      let ingredientCost = parseFloat(p.recipe?.total_ingredient_cost || 0);

      // 브랜드 레시피인 경우 effective_cost로 재계산
      if (p.recipe && p.recipe.owner_type === 'brand' && p.recipe.recipeIngredients) {
        let recalculated = 0;
        p.recipe.recipeIngredients.forEach(ri => {
          if (ri.ingredient) {
            recalculated += (lineCost(ri, costMap) || 0);
          }
        });
        ingredientCost = recalculated;
      }
      ingredientCost *= perSaleFactor(p.recipe);   // 여러 인분 레시피면 메뉴 1개 몫만 (utils/recipeYield)

      const price = parseFloat(p.price);
      return {
        id: p.id,
        name: p.name,
        code: p.code,
        price,
        category: p.category,
        has_recipe: !!p.recipe_id,
        recipe_id: p.recipe_id,
        recipe_name: p.recipe?.name || null,
        ingredient_cost: ingredientCost,
        profit_margin: p.recipe ? ((price - ingredientCost) / price * 100).toFixed(1) : null
      };
    });

    res.json({ success: true, data });
  } catch (error) {
    console.error('Error fetching products recipe status:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch products' });
  }
});

// Link/update recipe for a product
router.put('/restaurants/:restaurantId/products/:productId/recipe', async (req, res) => {
  const transaction = await database.sequelize.transaction();

  try {
    const { restaurantId, productId } = req.params;
    const { recipe_id } = req.body;

    const product = await Product.findOne({
      where: {
        id: productId,
        restaurant_id: restaurantId
      }
    });

    if (!product) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    // If recipe_id is provided, verify it exists
    if (recipe_id) {
      const recipe = await Recipe.findByPk(recipe_id);
      if (!recipe) {
        await transaction.rollback();
        return res.status(404).json({ success: false, message: 'Recipe not found' });
      }
    }

    await product.update({ recipe_id: recipe_id || null }, { transaction });

    await transaction.commit();

    res.json({
      success: true,
      message: recipe_id ? 'Recipe linked successfully' : 'Recipe unlinked successfully',
      data: { product_id: productId, recipe_id }
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Error updating product recipe:', error);
    res.status(500).json({ success: false, message: 'Failed to update product recipe' });
  }
});

// Create inline recipe for a product (creates recipe and links it)
router.post('/restaurants/:restaurantId/products/:productId/recipe', async (req, res) => {
  const transaction = await database.sequelize.transaction();

  try {
    const { restaurantId, productId } = req.params;
    const { name, description, ingredients, prep_time, cook_time, instructions_summary, instructions_detail } = req.body;

    const product = await Product.findOne({
      where: {
        id: productId,
        restaurant_id: restaurantId
      }
    });

    if (!product) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    // Get restaurant's brand_id
    const restaurant = await Restaurant.findByPk(restaurantId);

    // Create recipe
    const recipe = await Recipe.create({
      owner_type: 'restaurant',
      restaurant_id: parseInt(restaurantId),
      brand_id: restaurant?.brand_id || null,
      name: name || product.name,
      description,
      prep_time,
      cook_time,
      instructions_summary,
      instructions_detail,
      is_active: true
    }, { transaction });

    // Add ingredients if provided (with effective cost)
    let totalCost = 0;
    const costMap = await getRestaurantCostMap(restaurantId);
    if (ingredients && ingredients.length > 0) {
      for (const ing of ingredients) {
        const ingredient = await Ingredient.findByPk(ing.ingredient_id);
        const cost = lineCost({ quantity: ing.quantity, unit: ing.unit, ingredient }, costMap) || 0;
        totalCost += cost;

        await RecipeIngredient.create({
          recipe_id: recipe.id,
          ingredient_id: ing.ingredient_id,
          quantity: ing.quantity,
          unit: ing.unit,
          cost,
          notes: ing.notes
        }, { transaction });
      }

      // Update recipe total cost
      await recipe.update({ total_ingredient_cost: totalCost }, { transaction });
    }

    // Link recipe to product
    await product.update({ recipe_id: recipe.id }, { transaction });

    await transaction.commit();

    res.json({
      success: true,
      message: 'Recipe created and linked successfully',
      data: {
        product_id: productId,
        recipe_id: recipe.id,
        recipe_name: recipe.name,
        total_ingredient_cost: totalCost
      }
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Error creating product recipe:', error);
    res.status(500).json({ success: false, message: 'Failed to create product recipe' });
  }
});

// Update recipe ingredients for a product's recipe
router.put('/restaurants/:restaurantId/products/:productId/recipe/ingredients', async (req, res) => {
  const transaction = await database.sequelize.transaction();

  try {
    const { restaurantId, productId } = req.params;
    const { ingredients } = req.body;

    const product = await Product.findOne({
      where: {
        id: productId,
        restaurant_id: restaurantId
      }
    });

    if (!product || !product.recipe_id) {
      await transaction.rollback();
      return res.status(404).json({ success: false, message: 'Product or recipe not found' });
    }

    const recipeId = product.recipe_id;

    // Delete existing ingredients
    await RecipeIngredient.destroy({
      where: { recipe_id: recipeId },
      transaction
    });

    // Add new ingredients (with effective cost)
    let totalCost = 0;
    const costMap = await getRestaurantCostMap(restaurantId);
    if (ingredients && ingredients.length > 0) {
      for (const ing of ingredients) {
        const ingredient = await Ingredient.findByPk(ing.ingredient_id);
        const cost = lineCost({ quantity: ing.quantity, unit: ing.unit, ingredient }, costMap) || 0;
        totalCost += cost;

        await RecipeIngredient.create({
          recipe_id: recipeId,
          ingredient_id: ing.ingredient_id,
          quantity: ing.quantity,
          unit: ing.unit,
          cost,
          notes: ing.notes
        }, { transaction });
      }
    }

    // Update recipe total cost
    await Recipe.update(
      { total_ingredient_cost: totalCost },
      { where: { id: recipeId }, transaction }
    );

    await transaction.commit();

    res.json({
      success: true,
      message: 'Recipe ingredients updated successfully',
      data: {
        recipe_id: recipeId,
        total_ingredient_cost: totalCost,
        ingredient_count: ingredients?.length || 0
      }
    });
  } catch (error) {
    await transaction.rollback();
    console.error('Error updating recipe ingredients:', error);
    res.status(500).json({ success: false, message: 'Failed to update recipe ingredients' });
  }
});

// Get available recipes to link (not yet linked to any product in this restaurant)
router.get('/restaurants/:restaurantId/recipes/available', async (req, res) => {
  try {
    const { restaurantId } = req.params;

    // Get restaurant's brand_id
    const restaurant = await Restaurant.findByPk(restaurantId);
    const brandId = restaurant?.brand_id;

    // Find recipes available for this restaurant
    const recipes = await Recipe.findAll({
      where: {
        [Op.or]: [
          { restaurant_id: restaurantId },
          ...(brandId ? [{ brand_id: brandId, owner_type: 'brand' }] : [])
        ],
        is_active: true
      },
      attributes: ['id', 'name', 'description', 'category', 'total_ingredient_cost', 'owner_type', 'yield_amount', 'yield_unit'],
      include: [{
        model: RecipeIngredient,
        as: 'recipeIngredients',
        include: [{ model: Ingredient, as: 'ingredient', attributes: ['id', 'unit', 'unit_cost', 'base_quantity'] }]
      }],
      order: [['name', 'ASC']]
    });

    // 브랜드 레시피에 대해 effective_cost 재계산
    const costMap = await getRestaurantCostMap(restaurantId);
    const enriched = recipes.map(r => {
      const plain = r.toJSON();
      if (plain.owner_type === 'brand' && plain.recipeIngredients) {
        let effectiveTotal = 0;
        plain.recipeIngredients.forEach(ri => {
          if (ri.ingredient) {
            effectiveTotal += (lineCost(ri, costMap) || 0);
          }
        });
        plain.effective_ingredient_cost = effectiveTotal;
      } else {
        plain.effective_ingredient_cost = parseFloat(plain.total_ingredient_cost || 0);
      }
      delete plain.recipeIngredients; // 응답에서 재료 상세 제외
      return plain;
    });

    res.json({ success: true, data: enriched });
  } catch (error) {
    console.error('Error fetching available recipes:', error);
    res.status(500).json({ success: false, message: 'Failed to fetch recipes' });
  }
});

// Calculate ingredient cost for a product
router.get('/restaurants/:restaurantId/products/:productId/ingredient-cost', async (req, res) => {
  try {
    const { restaurantId, productId } = req.params;

    const product = await Product.findOne({
      where: {
        id: productId,
        restaurant_id: restaurantId
      },
      include: [{
        model: Recipe,
        as: 'recipe',
        include: [{
          model: RecipeIngredient,
          as: 'recipeIngredients',
          include: [{
            model: Ingredient,
            as: 'ingredient',
            attributes: ['id', 'name', 'unit', 'unit_cost', 'base_quantity']
          }]
        }]
      }]
    });

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    if (!product.recipe) {
      return res.json({
        success: true,
        data: {
          product_id: productId,
          product_name: product.name,
          product_price: parseFloat(product.price),
          has_recipe: false,
          ingredient_cost: 0,
          profit_margin: 100
        }
      });
    }

    // 레스토랑 코스트 오버라이드 적용
    const costMap = await getRestaurantCostMap(restaurantId);

    let totalCost = 0;
    const ingredientBreakdown = [];

    product.recipe.recipeIngredients?.forEach(ri => {
      const effectiveUnitCost = getEffectiveCost(ri.ingredient, costMap);
      const quantity = parseFloat(ri.quantity);
      const cost = lineCost(ri, costMap) || 0;
      totalCost += cost;

      ingredientBreakdown.push({
        ingredient_name: ri.ingredient?.name,
        quantity,
        unit: ri.unit,
        unit_cost: effectiveUnitCost,
        brand_cost: parseFloat(ri.ingredient?.unit_cost || 0),
        total_cost: cost
      });
    });

    totalCost *= perSaleFactor(product.recipe);   // 메뉴 1개 몫 (재료별 줄은 레시피 전체 그대로)
    const productPrice = parseFloat(product.price);
    const profitMargin = productPrice > 0 ? ((productPrice - totalCost) / productPrice * 100) : 0;

    res.json({
      success: true,
      data: {
        product_id: productId,
        product_name: product.name,
        product_price: productPrice,
        has_recipe: true,
        recipe_name: product.recipe.name,
        ingredient_cost: totalCost,
        profit_margin: profitMargin.toFixed(1),
        ingredients: ingredientBreakdown
      }
    });
  } catch (error) {
    console.error('Error calculating ingredient cost:', error);
    res.status(500).json({ success: false, message: 'Failed to calculate ingredient cost' });
  }
});

module.exports = router;
