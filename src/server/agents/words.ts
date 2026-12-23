// The words a label is made of: short, common, easy to tell apart and harmless next to each other.
// Changing the list changes only labels made later. Fewer words would make a label easier to guess.
export const WORDS: readonly string[] = `
able acid acorn acre actor adapt add adobe adult agile air aisle alarm album alert alley almond
alpine amber ample anchor angle ankle annual answer antler anvil apple apricot april apron
arcade arch arctic arena armor aroma arrow artist ash aspen aster atlas atom attic august autumn
avenue avid awake award axis azure bacon badge badger bagel baker balance balcony ballad balloon
bamboo banana band banjo bank banner barber bark barley barn barrel basil basin basket bath
baton bay beach beacon bead beam bean bear beaver bed beech beet bell belt bench berry bike
birch bird biscuit bison blade blanket blaze blend blink block bloom blossom blue boat bobcat
bold bolt bonus book boot border bottle bounce bowl box bracket braid branch brass brave bread
breeze brick bridge brief bright brisk bronze brook broom brother brush bubble bucket buckle
budget buffalo bugle builder bulb bundle bunny burrow bus butter button cabin cable cactus cadet
cake calm camel camera camp canal candle canoe canvas canyon cape car caramel carbon card cargo
carpet carrot cart carve cash castle cat cattle cave cedar celery cello cement center cereal
chair chalk champ chapel chapter charm chart cheese cheetah chef cherry chess chest chestnut
chicken chief chili chime chip chorus cider cinema circle citrus city civic clam clap clarinet
class clay clean clerk clever cliff climb clinic clock cloud clover coast coat cobalt cobra
cocoa coconut code coffee coin collar colony color comet comfort comic compass concert copper
coral cork corn corner cosmic cotton couch county court cousin cover cowboy coyote crab craft
crane crater crayon cream creek crescent crew cricket crisp crop crow crown cruise crystal cube
cup curb curry curtain curve cushion cycle cypress daily dairy daisy dance dapper dash data dawn
day deck deer delta denim depot desert desk dial diamond diary dill dime diner dinner disc diver
dock doctor dolphin domain dome donkey donut door dough dove dragon drama drawer dream dress
drift drum duck dune dusk dust eager eagle early earth easel east easy echo eclipse edge editor
eight elastic elbow elder elegant element elk elm ember emerald empire engine enjoy epic equal
estate even evening evergreen exact expert extra fable fabric factor fair falcon family famous
fancy farmer fast feather fence fern ferry festival fiber fiddle field fig figure film final
finch finger fir fire first fish five flag flame flannel flash flask fleet flight flint float
flock floor flour flower fluent flute foam focus fog folder folk forest fork fort fossil
fountain four fox frame fresh friend frog front frost fruit fudge full future galaxy gallery
gallon game garage garden garlic garnet gate gather gazelle gear gecko gem genius gentle geyser
giant ginger giraffe glacier glad glass glide globe glove glow goat gold golf good goose gopher
gorge grace grain grand granite grape graph grass gravel great green grid grill grove guitar
gull gust gym habit half hall hammer hammock hamster hand handle happy harbor hardy harp harvest
hat haven hawk hazel heart hearth heather hedge height helmet herb hero heron hickory hill hippo
hive hobby hockey holly home honest honey hood hoof hope horizon horn horse hotel house hub
human humble hummus husky ice icicle icon idea igloo inch indigo ink inlet insect iris iron
island ivory ivy jacket jade jaguar jam jar jasmine jazz jelly jersey jet jewel jigsaw join
joker jolly journal joy judge juggle juice july jumbo jump june jungle junior juniper jury kale
kangaroo kayak keen kelp kernel kettle key keyboard kind king kiosk kitchen kite kitten kiwi
knee knight knot koala label ladder lagoon lake lamp lantern larch large lark laser latch laugh
laurel lava lavender lawn leader leaf learn leather ledge legend lemon lentil leopard lesson
letter level library light lilac lily lime linen lion list little lively lizard llama lobby
lobster local locket lodge logic lotus loud loyal lucky lunar lunch lynx lyric machine magenta
magic magnet magpie major mammal mango manor maple marble march margin marina market marlin
marsh mascot mask meadow medal melody melon member mentor menu merit merry metal meteor method
metro middle mild mile milk million mimosa mineral mint minute mirror mitten mobile model modern
modest moment monkey month moon moose morning mosaic moss motor mountain mouse muffin mural
museum mushroom music mustard myth name napkin narrow native nature navy neat nebula nectar
needle neon nest nickel nimble nine noble noise noodle north notable note novel nugget number
nurse nutmeg oak oasis oat object oboe ocean october octopus odyssey olive omega one onion onyx
opal open opera orange orbit orchard orchid order organ origin otter oval oven owl oxygen oyster
ozone paddle page paint palace palm pancake panda panel panther papaya paper parade park parrot
party pasta pastel pasture path patio patrol peace peach peacock peak peanut pear pearl pebble
pecan pedal pelican pencil penguin penny people pepper perfect petal phone photo piano pickle
picnic picture pier pigeon pilot pine pink pioneer pixel pizza plain planet plank plate plaza
plum pocket poem poet point polar polite pond pony popcorn poplar poppy porch portal postcard
potato powder prairie present pretzel prime prince print prism prize promise proper proud public
puddle puffin pulse pumpkin puppet puppy purple puzzle quail quality quarry quartz queen quest
quick quiet quill quilt quince quiver quiz quota rabbit raccoon radar radio radish raft rain
rainbow raisin ranch range ranger rapid raven recipe record reef regal relay remedy report
rescue resort ribbon rice ridge ring ripple river road robin robot rocket rodeo roof room
rooster root rope rose rotor round route royal ruby rudder rugby ruler rumba rural rustic saddle
saffron sage sail salad salmon salsa salt sand sandal sapphire satin saturn sauce savanna scale
scarf scenic school science scooter score scout screen script sculptor sea seal season second
seed senior sequoia sesame seven shadow shark shelf shell sherbet shield shine shirt shore short
shovel shrimp signal silent silk silver simple singer siren sister six skate sketch ski skill
sky slate sleek sleigh slim slope sloth smart smile smooth snack snail snow soap soccer social
socket sofa soft solar solid sonar song sonnet soup south space spark sparrow speaker speed
spice spider spinach spiral splash spoon sport spring sprout spruce square squash squid squirrel
stable stadium staff stage stamp star station steady steam steel stem step stereo stew stone
stool store stork storm story stove straw stream street string studio sturdy style sugar suit
summer summit sun sunny sunset super surf swan sweater sweet swift swing symbol syrup system
table tablet taco talent tango tape target tea teacher teal team temple ten tender tennis tent
theater thimble thistle thread three thunder thyme ticket tidal tiger timber tiny tiptoe toast
today tomato tooth topaz torch tortoise total toucan tower town toy track tractor trail train
travel treasure tree triangle tribe trio trophy tropic trout truck true trumpet trunk trust
tulip tundra tunnel turkey turnip turtle tuxedo twelve twig twin two umbrella unicorn union
unique unit upbeat upper urban useful usual vacuum valley value van vanilla vapor velvet vendor
venture verse vessel vest video village vine vinyl viola violet violin vision visitor vital
vivid voice volcano volume voyage waffle wagon walnut walrus wander warm water wave wealth
weather weaver wedge week west whale wheat wheel whisk whisper white wide wild willow wind
window wing winter wisdom wise wizard wolf wombat wonder wood wool word world worthy wren wrist
writer yacht yam yard year yellow yogurt young yucca zebra zenith zephyr zero zesty zigzag zinc
zinnia zone zoom
`
  .trim()
  .split(/\s+/);
