/**
 * Script to update package images in kina_v2 schema
 * Run this with: node update-package-images-kina-v2.js
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.error('Error: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env file');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseServiceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false
  },
  db: {
    schema: 'kina_v2'
  }
});

// Package image mappings (update by title)
const imageUpdates = [
  {
    title: 'Standard Room',
    image_url: '/assets/Room EDITED1.png'
  },
  {
    title: 'Open Cottage',
    image_url: '/assets/YellowStoneEDITED3.png'
  },
  {
    title: 'Standard Cottage',
    image_url: '/assets/cottage_1.JPG'
  },
  {
    title: 'Family Cottage',
    image_url: '/assets/CottageEdited4.png'
  },
  {
    title: 'Grand Function Hall',
    image_url: '/assets/FUNCTION HALLWAY EDITED2.png'
  },
  {
    title: 'Intimate Function Hall',
    image_url: '/assets/FUNCTION HALLWAY EDITED2.png'
  }
];

async function updatePackageImages() {
  console.log('Starting package image updates in kina_v2 schema...\n');
  
  let successCount = 0;
  let errorCount = 0;
  
  for (const update of imageUpdates) {
    try {
      // Find package by title
      const { data: packages, error: findError } = await supabase
        .from('packages')
        .select('id, title, image_url')
        .eq('title', update.title)
        .limit(1);
      
      if (findError) {
        console.error(`❌ Error finding "${update.title}":`, findError.message);
        errorCount++;
        continue;
      }
      
      if (!packages || packages.length === 0) {
        console.warn(`⚠️  Package "${update.title}" not found in kina_v2 schema. Skipping...`);
        errorCount++;
        continue;
      }
      
      const packageId = packages[0].id;
      const oldImageUrl = packages[0].image_url;
      
      // Update the package
      const { data: updatedPackage, error: updateError } = await supabase
        .from('packages')
        .update({ 
          image_url: update.image_url,
          updated_at: new Date().toISOString()
        })
        .eq('id', packageId)
        .select()
        .single();
      
      if (updateError) {
        console.error(`❌ Error updating "${update.title}":`, updateError.message);
        errorCount++;
        continue;
      }
      
      console.log(`✅ Updated "${update.title}"`);
      console.log(`   Old: ${oldImageUrl}`);
      console.log(`   New: ${update.image_url}\n`);
      successCount++;
    } catch (error) {
      console.error(`❌ Unexpected error updating "${update.title}":`, error.message);
      errorCount++;
    }
  }
  
  console.log(`📊 Summary: ${successCount} successful, ${errorCount} errors`);
  
  if (successCount > 0) {
    console.log('\n✅ Package images updated successfully in kina_v2 schema!');
    console.log('   Refresh your admin dashboard to see the changes.');
  }
  
  if (errorCount > 0) {
    console.log('\n⚠️  Some packages could not be updated. Check the errors above.');
  }
}

// Run the update
updatePackageImages()
  .then(() => {
    console.log('\n✨ Done!');
    process.exit(0);
  })
  .catch((error) => {
    console.error('\n❌ Fatal error:', error);
    process.exit(1);
  });

